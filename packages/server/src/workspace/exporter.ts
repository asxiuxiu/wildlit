import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scrubTopic } from '@inkframe/core';
import type { Db } from '@inkframe/db';
import { TopicSchema, IDEA_STATES, IDEA_KINDS, IDEA_RELATIONS, ExerciseSourceSnapshotSchema, FeedbackReportSchema, OPENING_FIELDS, PlanContentSchema, DialogueSchema, ReflectionInputSchema, REFLECTION_KINDS, EXPORT_FORMAT_VERSION, SCENE_FIELDS, type ExportFormat, type ExportResult, type ImportResult } from '@inkframe/shared';
import { HttpError } from '../http';
import { diag } from '../diagnostics';

/**
 * 导出：白名单序列化。每张表的 toExport 显式列出导出的列（SELECT 只取这些列），
 * 不 SELECT *、不 JSON.stringify 整行、不靠循环「排除」敏感字段。
 * 不导出：book.source_path、密钥（本来就不在库里）、view_state、settings、tool_call / run_event（含工具原始参数）、
 * message.refs 与模型原始响应（只留正文）、AI 方法草稿、诊断日志、搜索索引。
 */

type Row = Record<string, unknown>;

interface TableExport {
  table: string;
  /** 导出的列：顺序即 JSON 里的字段顺序 */
  columns: readonly string[];
  /** 在 SELECT 结果上再做的字段变换（只缩减，不增加敏感信息） */
  transform?: (row: Row) => Row;
}

const modelIdOnly = (raw: unknown): string => {
  try { return JSON.stringify({ sourceId: '', modelId: (JSON.parse(String(raw)) as { modelId?: string }).modelId ?? '' }); } catch { return JSON.stringify({ sourceId: '', modelId: '' }); }
};

/** 导出与导入共用的表定义；顺序满足外键依赖 */
const TABLES: readonly TableExport[] = [
  { table: 'book', columns: ['id', 'title', 'source_sha256', 'source_charset', 'char_count', 'imported_at'] },
  { table: 'content', columns: ['book_id', 'text'] },
  { table: 'block', columns: ['id', 'book_id', 'offset', 'length', 'kind'] },
  { table: 'chapter', columns: ['id', 'book_id', 'ordinal', 'title', 'start_block', 'end_block', 'source', 'confidence', 'volume'] },
  { table: 'run', columns: ['id', 'book_id', 'lens_id', 'lens_version', 'scope', 'model_ref', 'status', 'stop_reason', 'token_in', 'token_out', 'started_at', 'ended_at', 'error', 'depth', 'target_node_id', 'question'], transform: (row) => ({ ...row, model_ref: modelIdOnly(row.model_ref) }) },
  { table: 'node', columns: ['id', 'run_id', 'book_id', 'type', 'title', 'summary', 'attrs', 'status', 'incomplete', 'created_at', 'origin', 'review', 'children_hash', 'updated_at', 'reviewed_by_user', 'children_seen'] },
  { table: 'edge', columns: ['id', 'run_id', 'book_id', 'from_node', 'to_node', 'type', 'note', 'created_at', 'origin', 'review', 'removed_at'] },
  { table: 'evidence', columns: ['id', 'node_id', 'edge_id', 'block_id', 'char_start', 'char_end', 'quote', 'status', 'located_by', 'created_at', 'role', 'origin', 'removed_at', 'removed_reason'] },
  { table: 'thread', columns: ['id', 'book_id', 'target_kind', 'target_id', 'created_at'] },
  { table: 'message', columns: ['id', 'thread_id', 'role', 'author_model', 'content', 'status', 'at'] },
  { table: 'conclusion', columns: ['id', 'book_id', 'thread_id', 'target_kind', 'target_id', 'body_md', 'applies_when', 'not_when', 'review', 'primary_flag', 'supersedes', 'at', 'deleted_at'] },
  { table: 'exercise', columns: ['id', 'book_id', 'source_kind', 'source_id', 'title', 'spec', 'source_snapshot', 'status', 'created_at', 'closed_at'] },
  { table: 'attempt', columns: ['id', 'exercise_id', 'round', 'status', 'autosave', 'autosaved_at', 'submitted_at', 'created_at', 'closed_at', 'base_version_id', 'review', 'reviewed_at'] },
  { table: 'artifact', columns: ['id', 'attempt_id', 'kind', 'content', 'created_at', 'updated_at'] },
  { table: 'artifact_version', columns: ['id', 'artifact_id', 'seq', 'snapshot', 'frozen', 'label', 'created_at'], transform: (row) => ({ ...row, label: row.frozen ? '定稿' : row.label }) },
  { table: 'feedback', columns: ['id', 'attempt_id', 'version_id', 'report', 'model_ref', 'status', 'error', 'created_at', 'ready_at'], transform: (row) => ({ ...row, model_ref: modelIdOnly(row.model_ref) }) },
  { table: 'method', columns: ['id', 'name', 'claim_md', 'applies_when', 'not_when', 'explanation', 'origin', 'source_kind', 'source_id', 'source_label', 'created_at', 'updated_at'] },
  { table: 'writing_plan', columns: ['id', 'revision', 'content', 'updated_at'] },
  { table: 'writing_plan_revision', columns: ['plan_id', 'revision', 'content', 'updated_at'] },
  { table: 'topic', columns: ['id', 'revision', 'content', 'updated_at'] },
  { table: 'topic_erasure', columns: ['id', 'purge'] },
  { table: 'reflection', columns: ['id', 'revision', 'content', 'updated_at'] },
  { table: 'reflection_revision', columns: ['reflection_id', 'revision', 'content', 'updated_at'] },
  { table: 'reflection_dialogue', columns: ['id', 'reflection_id', 'payload', 'at'] },
  { table: 'method_link', columns: ['method_id', 'kind', 'ref_id', 'label', 'book_id', 'created_at'] },
];

const SCENE_LABELS = SCENE_FIELDS.filter((field) => field.key !== 'title').map((field) => [field.key, field.label] as const);

const quote = (column: string): string => `"${column}"`;

/** 每张表在「整个工作区 / 一本书」范围下的 WHERE */
function scopeWhere(table: string, bookId: string | undefined): { where: string; args: unknown[] } {
  if (table === 'method') return { where: bookId ? 'deleted_at IS NULL AND id IN (SELECT method_id FROM method_link WHERE book_id = ?)' : 'deleted_at IS NULL', args: bookId ? [bookId] : [] };
  if (table === 'method_link') return { where: bookId ? 'method_id IN (SELECT method_id FROM method_link WHERE book_id = ?) AND method_id IN (SELECT id FROM method WHERE deleted_at IS NULL)' : 'method_id IN (SELECT id FROM method WHERE deleted_at IS NULL)', args: bookId ? [bookId] : [] };
  if (!bookId) return { where: '1 = 1', args: [] };
  if (table.startsWith('topic') || table.startsWith('reflection') || table.startsWith('writing_plan')) return { where: '0', args: [] };
  const byBook: Record<string, string> = {
    book: 'id = ?', content: 'book_id = ?', block: 'book_id = ?', chapter: 'book_id = ?', run: 'book_id = ?', node: 'book_id = ?', edge: 'book_id = ?', thread: 'book_id = ?', conclusion: 'book_id = ?', exercise: 'book_id = ?',
    evidence: 'COALESCE(node_id IN (SELECT id FROM node WHERE book_id = ?), 0) OR COALESCE(edge_id IN (SELECT id FROM edge WHERE book_id = ?), 0)',
    message: 'thread_id IN (SELECT id FROM thread WHERE book_id = ?)',
    attempt: 'exercise_id IN (SELECT id FROM exercise WHERE book_id = ?)',
    artifact: 'attempt_id IN (SELECT a.id FROM attempt a JOIN exercise e ON e.id = a.exercise_id WHERE e.book_id = ?)',
    artifact_version: 'artifact_id IN (SELECT f.id FROM artifact f JOIN attempt a ON a.id = f.attempt_id JOIN exercise e ON e.id = a.exercise_id WHERE e.book_id = ?)',
    feedback: 'attempt_id IN (SELECT a.id FROM attempt a JOIN exercise e ON e.id = a.exercise_id WHERE e.book_id = ?)',
  };
  const where = byBook[table]!;
  return { where, args: Array.from({ length: where.split('?').length - 1 }, () => bookId) };
}

function toExport(db: Db, spec: TableExport, bookId: string | undefined): Row[] {
  const { where, args } = scopeWhere(spec.table, bookId);
  const rows = db.prepare(`SELECT ${spec.columns.map(quote).join(', ')} FROM ${spec.table} WHERE ${where} ORDER BY rowid`).all(...args) as Row[];
  return spec.transform ? rows.map(spec.transform) : rows;
}

export interface ExportDoc {
  format: 'inkframe-export';
  version: number;
  exportedAt: string;
  appVersion: string;
  scope: { bookId: string | null };
  lenses: Array<{ id: string; key: string; version: number; name: string; spec: string; builtin: number }>;
  tables: Record<string, Row[]>;
}

export function buildExport(db: Db, input: { bookId?: string; appVersion: string }): ExportDoc {
  if (input.bookId && !db.prepare('SELECT 1 FROM book WHERE id = ?').get(input.bookId)) throw new HttpError(404, 'NOT_FOUND', '书不存在');
  const tables = Object.fromEntries(TABLES.map((spec) => [spec.table, toExport(db, spec, input.bookId)]));
  const lensIds = [...new Set((tables.run ?? []).map((row) => row.lens_id as string))];
  const lenses = lensIds.map((id) => db.prepare('SELECT id, key, version, name, spec, builtin FROM lens WHERE id = ?').get(id) as ExportDoc['lenses'][number]).filter(Boolean);
  return { format: 'inkframe-export', version: EXPORT_FORMAT_VERSION, exportedAt: new Date().toISOString(), appVersion: input.appVersion, scope: { bookId: input.bookId ?? null }, lenses, tables };
}

/* ---------- Markdown：人读合集，书 → 章 → 节点，证据用引用块 ---------- */

const quoteBlock = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n');
const parse = <T>(raw: unknown, fallback: T): T => { try { return JSON.parse(String(raw)) as T; } catch { return fallback; } };

function renderLegacyDraft(out: string[], raw: unknown): void {
  const content = parse<{ fields?: Record<string, string>; paragraphs?: string[]; scenes?: Array<Record<string, string>> }>(raw, {});
  for (const [key, value] of Object.entries(content.fields ?? {})) {
    if (value.trim()) out.push(`- ${OPENING_FIELDS.find(field => field.key === key)?.label ?? key}：${value}`);
  }
  for (const paragraph of content.paragraphs ?? []) if (paragraph.trim()) out.push(paragraph, '');
  content.scenes?.forEach((scene, index) => {
    out.push(`- 场景 ${index + 1}：${scene['title'] ?? ''}`);
    for (const [key, label] of SCENE_LABELS) if (scene[key]?.trim()) out.push(`  - ${label}：${scene[key]}`);
  });
  out.push('');
}

export function renderMarkdown(doc: ExportDoc): string {
  const t = doc.tables;
  const out: string[] = ['# 象外 导出', '', `导出于 ${doc.exportedAt} · 应用版本 ${doc.appVersion}`, ''];
  for (const book of t.book ?? []) {
    out.push(`## ${book.title as string}`, '', `${(book.char_count as number).toLocaleString('zh-CN')} 字 · 编码 ${book.source_charset as string}`, '');
    const chapters = (t.chapter ?? []).filter((row) => row.book_id === book.id).sort((a, b) => (a.ordinal as number) - (b.ordinal as number));
    const chapterOf = (blockId: number): Row | undefined => chapters.find((row) => blockId >= (row.start_block as number) && blockId <= (row.end_block as number));
    const nodes = (t.node ?? []).filter((row) => row.book_id === book.id);
    const evidenceOf = (nodeId: unknown): Row[] => (t.evidence ?? []).filter((row) => row.node_id === nodeId && !row.removed_at);
    const grouped = new Map<string, Row[]>();
    for (const node of nodes) {
      const first = evidenceOf(node.id)[0];
      const chapter = first ? chapterOf(first.block_id as number) : undefined;
      const key = chapter ? String(chapter.ordinal) : '';
      grouped.set(key, [...(grouped.get(key) ?? []), node]);
    }
    for (const chapter of chapters) {
      const list = grouped.get(String(chapter.ordinal));
      if (!list?.length) continue;
      out.push(`### ${chapter.title as string}`, '');
      for (const node of list) {
        out.push(`#### ${node.title as string}`, '', `${node.origin === 'user' ? '我' : 'AI'} · ${node.type as string} · ${node.review as string}`, '', node.summary as string, '');
        for (const item of evidenceOf(node.id)) out.push(quoteBlock(item.quote as string), '');
        for (const conclusion of (t.conclusion ?? []).filter((row) => row.target_id === node.id && !row.deleted_at)) {
          out.push(`**我的结论**：${conclusion.body_md as string}`);
          if (conclusion.applies_when) out.push(`- 适用：${conclusion.applies_when as string}`);
          if (conclusion.not_when) out.push(`- 不适用：${conclusion.not_when as string}`);
          out.push('');
        }
      }
    }
    const loose = grouped.get('');
    if (loose?.length) {
      out.push('### 未定位到章节的节点', '');
      for (const node of loose) out.push(`- **${node.title as string}**：${node.summary as string}`);
      out.push('');
    }
  }
  if (t.writing_plan?.length) {
    out.push('## 我的构思', '');
    for (const row of t.writing_plan) {
      const plan = PlanContentSchema.parse(JSON.parse(String(row.content)));
      out.push('### ' + plan.title, '');
      for (const card of plan.cards) {
        out.push('#### ' + card.title, '', card.notes, '');
        for (const item of card.materials ?? []) out.push('- 参考 · ' + item.attribution + ' · ' + item.title);
      }
    }
  }
  for (const row of t.topic ?? []) {
    const topic = TopicSchema.parse(JSON.parse(String(row.content)));
    out.push('## ' + (topic.purpose === 'plan' ? '构思' : '积累') + ' · ' + topic.title, '', topic.question, '');
    for (const turn of topic.turns) {
      out.push('### ' + turn.at + ' ' + turn.branch, '', '我 · ' + turn.message, '');
      for (const src of turn.sources) out.push('> ' + src.attribution + ' · ' + src.excerpt, '');
      if (turn.answer) out.push('AI · ' + turn.answer, '');
      if (turn.news) {
        out.push((turn.news.automatic ? '自动查新闻' : '查新闻') + ' · ' + turn.news.query, '');
        turn.news.items.forEach((item,i) => out.push('- [' + (i+1) + '] ' + (item.dateApprox ? '约' : '') + item.date + ' ' +
          item.title + ' · ' + (item.partial ? '已读原文节选' : item.read ? '已读原文' : item.snippet ? '标题与摘要' : '仅标题') + ' <' + item.url + '>'));
        out.push('');
      }
    }
    for (const card of topic.ideas) out.push('- ' + IDEA_KINDS[card.kind] + ' · ' + IDEA_STATES[card.state] + ' · ' +
      ({ author: '我', ai: 'AI', source: '引用' })[card.origin] + ' · ' + card.branch + ' ' + card.body, '');
    const label = (id: string) => topic.ideas.find(i => i.id === id)?.body ?? '已移除';
    for (const tie of topic.ties) out.push(label(tie.from) + ' → ' + IDEA_RELATIONS[tie.type] + ' → ' + label(tie.to), tie.note, '');
  }
  if (t.reflection?.length) {
    out.push('## 我的积累', '');
    for (const row of t.reflection) {
      const item = ReflectionInputSchema.parse(JSON.parse(String(row.content)));
      out.push('### ' + item.title, REFLECTION_KINDS[item.kind] + ' · ' + item.tags.join('、'), '', item.body, item.exception, item.application);
      for (const link of item.connections) out.push('- ' + link.attribution + ' · ' + link.title + '　' + link.excerpt);
      out.push('');
    }
  }
  if ((t.method ?? []).length > 0) {
    out.push('## 方法', '');
    for (const method of t.method ?? []) {
      out.push(`### ${method.name as string}`, '', `**主张**：${method.claim_md as string}`, '');
      if (method.applies_when) out.push(`- 适用：${method.applies_when as string}`);
      out.push(`- 不适用：${method.not_when as string}`, `- 我的解释：${method.explanation as string}`, `- 来源：${method.source_label as string}`);
      for (const link of (t.method_link ?? []).filter((row) => row.method_id === method.id && row.kind !== 'book')) out.push(`- 案例：${link.label as string}`);
      out.push('');
    }
  }
  if ((t.exercise ?? []).length > 0) {
    out.push('## 历史练习存档', '');
    for (const exercise of t.exercise ?? []) {
      const spec = parse<{ goal?: string }>(exercise.spec, {});
      out.push(`### ${exercise.title as string}`, '', `训练目标：${spec.goal ?? ''}`, '');
      const source = ExerciseSourceSnapshotSchema.safeParse(parse(exercise.source_snapshot, null));
      if (source.success) {
        out.push('来源 · ' + source.data.label, source.data.detail, source.data.summary, '');
        for (const item of source.data.evidence) out.push(item.label, quoteBlock(item.quote), '');
      }
      for (const attempt of (t.attempt ?? []).filter((row) => row.exercise_id === exercise.id)) {
        out.push(`#### 第 ${attempt.round as number} 轮`, '');
        const artifacts = (t.artifact ?? []).filter(row => row.attempt_id === attempt.id);
        const versions = (t.artifact_version ?? []).filter(row => artifacts.some(a => a.id === row.artifact_id));
        for (const version of versions) {
          out.push(`**${version.frozen ? '定稿' : version.label as string} · ${version.created_at as string}**`, '');
          renderLegacyDraft(out, version.snapshot);
        }
        if (attempt.autosave) {
          out.push('**未提交草稿**', '');
          renderLegacyDraft(out, attempt.autosave);
        } else {
          for (const artifact of artifacts) {
            if (versions.some(version => version.artifact_id === artifact.id && version.snapshot === artifact.content)) continue;
            out.push('**留存内容**', '');
            renderLegacyDraft(out, artifact.content);
          }
        }
        for (const feedback of (t.feedback ?? []).filter(row => row.attempt_id === attempt.id)) {
          const report = FeedbackReportSchema.safeParse(parse(feedback.report, null));
          const version = versions.find(row => row.id === feedback.version_id);
          out.push('**历史反馈' + (version ? ' · ' + String(version.label) : '') + '**', '');
          if (!report.success) { out.push('旧版反馈格式无法展开，请查看 JSON 存档。', ''); continue; }
          for (const check of report.data.hard) out.push(`- ${check.rule} · ${check.actual}（要求 ${check.required}）`);
          for (const item of [...report.data.structural, ...report.data.subjective]) {
            const anchor = item.target.kind === 'paragraph' ? '第 ' + (item.target.index + 1) + ' 段' : item.target.path;
            out.push(`- ${anchor} · ${item.observation}`, ('note' in item ? item.note : item.evidence) ?? '');
          }
          out.push(...report.data.gaps, '');
        }
        if (attempt.review) out.push(`复盘：${attempt.review as string}`, '');
      }
    }
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function stamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function writeExport(db: Db, input: { format: ExportFormat; bookId?: string; exportDir: string; appVersion: string }): ExportResult {
  const started = performance.now();
  const doc = buildExport(db, input);
  const body = input.format === 'json' ? JSON.stringify(doc) : renderMarkdown(doc);
  mkdirSync(input.exportDir, { recursive: true });
  const name = `inkframe-export-${stamp()}.${input.format}`;
  const path = join(input.exportDir, name);
  writeFileSync(path, body);
  const counts = Object.fromEntries(Object.entries(doc.tables).map(([table, rows]) => [table, rows.length]));
  const ms = Math.round(performance.now() - started);
  diag(`export.${input.format}`, { ms, count: Buffer.byteLength(body) });
  return { name, path, size: Buffer.byteLength(body), counts, ms };
}

/* ---------- 导入 export.json：按表校验后单事务写入 ---------- */

function invalid(message: string): HttpError {
  return new HttpError(400, 'BAD_REQUEST', `导入文件不合法：${message}`);
}

/** 导入只新增记录。文件携带的删除标记不能静默删除或改写用户当前工作区的数据。 */
function prepareTopics(db: Db, rows: Row[], markers: Row[]) {
  if (!rows.length && !markers.length) return;
  const local = db.prepare('SELECT id, purge FROM topic_erasure').all() as Array<{ id:string; purge:number }>;
  const deleted = new Set(local.map(m => m.id));
  const purge = new Set(local.filter(m => m.purge === 1).map(m => m.id));
  const newPurge = new Set<string>();
  const exists = db.prepare('SELECT 1 FROM topic WHERE id=?');
  const conflict = () => new HttpError(409, 'IMPORT_CONFLICT', '文件中的删除记录与本机话题或关联内容冲突。请导入到新的工作区。');
  for (const marker of markers) {
    const { id, purge:clear } = marker;
    if (typeof id !== 'string' || !TopicSchema.shape.id.safeParse(id).success || (clear !== 0 && clear !== 1)) throw invalid('话题删除记录格式错误');
    if (exists.get(id)) throw conflict();
    deleted.add(id);
    if (clear === 1 && !purge.has(id)) { purge.add(id); newPurge.add(id); }
  }
  if (newPurge.size) {
    for (const item of db.prepare('SELECT content FROM topic').iterate() as Iterable<{ content:string }>) {
      if (scrubTopic(TopicSchema.parse(JSON.parse(item.content)), newPurge)) throw conflict();
    }
  }
  for (const row of rows) {
    const topic = TopicSchema.parse(JSON.parse(String(row.content)));
    if (topic.id !== row.id || topic.revision !== row.revision || deleted.has(topic.id) ||
        topic.syncConflicts?.some(version => version.id !== topic.id)) throw invalid('话题版本不一致或已清理');
    if (scrubTopic(topic, purge)) {
      topic.revision += 1;
      row.revision = topic.revision;
    }
    row.content = JSON.stringify(topic);
  }
}

export function importExport(db: Db, path: string, onImported: (bookIds: string[]) => void): ImportResult {
  const started = performance.now();
  let doc: ExportDoc;
  try { doc = JSON.parse(readFileSync(path, 'utf8')) as ExportDoc; } catch { throw invalid('不是 JSON'); }
  if (doc?.format !== 'inkframe-export' || typeof doc.version !== 'number' || !doc.tables || typeof doc.tables !== 'object') throw invalid('不是象外的导出文件');
  if (doc.version > EXPORT_FORMAT_VERSION) throw invalid(`格式 v${doc.version} 比当前应用新`);
  // 只认白名单里的表与列，多余的一律不写
  for (const spec of TABLES) {
    const rows = doc.tables[spec.table] ?? [];
    if (!Array.isArray(rows)) throw invalid(`${spec.table} 不是列表`);
    for (const row of rows) if (!row || typeof row !== 'object') throw invalid(`${spec.table} 里有不合法的行`);
  }
  const t = (table: string): Row[] => doc.tables[table] ?? [];

  try {
    for (const row of [...t('writing_plan'), ...t('writing_plan_revision')]) PlanContentSchema.parse(JSON.parse(String(row.content)));
    for (const row of [...t('reflection'), ...t('reflection_revision')]) ReflectionInputSchema.parse(JSON.parse(String(row.content)));
    prepareTopics(db, t('topic'), t('topic_erasure'));
    for (const row of t('reflection_dialogue')) DialogueSchema.parse(JSON.parse(String(row.payload)));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw invalid('构思、积累或讨论格式错误');
  }
  const conflicts: string[] = [];
  for (const [table, label] of [['book', '书'], ['exercise', '练习'], ['method', '方法'], ['reflection', '积累'], ['topic', '话题'], ['writing_plan', '构思']] as const) {
    for (const row of t(table)) if (db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(row.id)) conflicts.push(`${label}「${String(row.title ?? row.name ?? row.id)}」`);
  }
  if (conflicts.length > 0) throw new HttpError(409, 'IMPORT_CONFLICT', `这些内容已在当前工作区：${conflicts.slice(0, 5).join('、')}${conflicts.length > 5 ? ' 等' : ''}`);

  // block.id 全书库单调递增：与现有 id 冲突时整体平移，章节区间与证据跟着平移，相对关系不变
  const importedIds = t('block').map((row) => Number(row.id));
  const existingMax = (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM block').get() as { n: number }).n;
  const shift = importedIds.length > 0 && Math.min(...importedIds) <= existingMax ? existingMax - Math.min(...importedIds) + 1 : 0;
  const shifted = (value: unknown): unknown => (typeof value === 'number' ? value + shift : value);

  const lensIdMap = new Map<string, string>();
  const insert = (spec: TableExport, row: Row): void => {
    if (spec.table === 'topic_erasure') {
      db.prepare('INSERT INTO topic_erasure(id,purge) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET purge=MAX(purge,excluded.purge)').run(row.id, row.purge);
      return;
    }
    const values = spec.columns.map((column) => (row[column] === undefined ? null : row[column]));
    db.prepare(`INSERT INTO ${spec.table} (${spec.columns.map(quote).join(', ')}) VALUES (${spec.columns.map(() => '?').join(', ')})`).run(...values);
  };
  const counts: Record<string, number> = {};
  db.transaction(() => {
    for (const lens of doc.lenses ?? []) {
      const existing = db.prepare('SELECT id FROM lens WHERE key = ? AND version = ?').get(lens.key, lens.version) as { id: string } | undefined;
      if (existing) { lensIdMap.set(lens.id, existing.id); continue; }
      db.prepare('INSERT INTO lens (id, key, version, name, spec, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(lens.id, lens.key, lens.version, lens.name, lens.spec, lens.builtin, new Date().toISOString());
      lensIdMap.set(lens.id, lens.id);
    }
    for (const spec of TABLES) {
      for (const raw of t(spec.table)) {
        let row = raw;
        if (spec.table === 'block') row = { ...row, id: shifted(row.id) };
        if (spec.table === 'chapter') row = { ...row, start_block: shifted(row.start_block), end_block: shifted(row.end_block) };
        if (spec.table === 'evidence') row = { ...row, block_id: shifted(row.block_id) };
        if (spec.table === 'run') {
          const lensId = lensIdMap.get(String(row.lens_id));
          if (!lensId) throw invalid('分析运行引用的镜头不在文件里');
          row = { ...row, lens_id: lensId, model_ref: modelIdOnly(row.model_ref) };
        }
        insert(spec, row);
      }
      counts[spec.table] = t(spec.table).length;
    }
  })();
  const bookIds = t('book').map((row) => String(row.id));
  onImported(bookIds);
  const ms = Math.round(performance.now() - started);
  diag('import.json', { ms, count: Object.values(counts).reduce((sum, value) => sum + value, 0) });
  return { counts, bookIds, ms };
}
