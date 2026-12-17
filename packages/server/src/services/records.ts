import type { Repos } from '@inkframe/db';
import type { RecentWork, RecordsResponse, RecoveryPoint } from '@inkframe/shared';

/** 只返回当前工作台可继续的内容。历史作答通过工作区导出保留。 */

const STATUS: Record<string, string> = { done: '已完成', cancelled: '已取消', failed: '失败', running: '运行中', queued: '排队中', awaiting_scope: '等待确认范围' };

type Raw = Record<string, unknown>;

export function getRecords(repos: Repos, limit = 30): RecordsResponse {
  const db = repos.db;
  const recent: RecentWork[] = [];
  const runs = db.prepare(`SELECT r.id, r.book_id, r.status, r.scope, COALESCE(r.ended_at, r.started_at) AS at, b.title AS book, l.name AS lens,
      (SELECT COUNT(*) FROM node n WHERE n.run_id = r.id) AS nodes
    FROM run r JOIN book b ON b.id = r.book_id LEFT JOIN lens l ON l.id = r.lens_id ORDER BY at DESC LIMIT ?`).all(limit) as Raw[];
  for (const run of runs) {
    const scope = JSON.parse(String(run.scope)) as { chapterFrom?: number; chapterTo?: number };
    recent.push({
      kind: 'run', id: String(run.id), title: `${String(run.lens ?? '分析')} · ${String(run.book)}`,
      detail: `第 ${scope.chapterFrom ?? '?'}–${scope.chapterTo ?? '?'} 章 · ${STATUS[String(run.status)] ?? String(run.status)} · ${Number(run.nodes)} 张卡片`,
      at: String(run.at ?? ''), bookId: String(run.book_id), runId: String(run.id), methodId: null,
    });
  }
  const methods = db.prepare('SELECT id, name, updated_at FROM method WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?').all(limit) as Raw[];
  for (const method of methods) {
    recent.push({ kind: 'method', id: String(method.id), title: `方法 · ${String(method.name)}`, detail: '用户方法', at: String(method.updated_at), bookId: null, runId: null, methodId: String(method.id) });
  }
  const reflections = db.prepare(`SELECT id, revision, json_extract(content, '$.title') title, updated_at FROM reflection ORDER BY updated_at DESC LIMIT ?`).all(limit) as Raw[];
  for (const item of reflections) recent.push({ kind: 'reflection', id: String(item.id), title: '积累 · ' + String(item.title), detail: '第 ' + Number(item.revision) + ' 版', at: String(item.updated_at), bookId: null, runId: null, methodId: null });
  for (const plan of repos.plans.list().slice(0, limit)) recent.push({ kind: 'plan', id: plan.id, title: '构思 · ' + plan.title, detail: '第 ' + plan.revision + ' 版', at: plan.updatedAt, bookId: null, runId: null, methodId: null });
  const topics = db.prepare(`SELECT id, json_extract(content,'$.purpose') purpose,json_extract(content,'$.title') title,
    json_array_length(content,'$.turns') turns,updated_at FROM topic WHERE json_extract(content,'$.archived')=0 ORDER BY updated_at DESC LIMIT ?`).all(limit) as Raw[];
  for (const row of topics) recent.push({ kind:row.purpose === 'plan' ? 'story' : 'topic',id:String(row.id),title:String(row.title),
    detail:(row.purpose === 'plan' ? '构思讨论' : '积累话题') + ' · ' + Number(row.turns) + ' 轮',at:String(row.updated_at),bookId:null,runId:null,methodId:null });
  const reading = db.prepare('SELECT p.book_id, p.chapter_ordinal, p.updated_at, b.title FROM read_position p JOIN book b ON b.id = p.book_id ORDER BY p.updated_at DESC LIMIT ?').all(limit) as Raw[];
  for (const item of reading) {
    recent.push({ kind: 'reading', id: String(item.book_id), title: `阅读 · ${String(item.title)}`, detail: `读到第 ${Number(item.chapter_ordinal)} 章`, at: String(item.updated_at), bookId: String(item.book_id), runId: null, methodId: null });
  }
  recent.sort((a, b) => b.at.localeCompare(a.at));

  const recovery: RecoveryPoint[] = [];
  const partial = db.prepare(`SELECT r.id, r.book_id, r.status, COALESCE(r.ended_at, r.started_at) AS at, b.title, (SELECT COUNT(*) FROM node n WHERE n.run_id = r.id) AS nodes
    FROM run r JOIN book b ON b.id = r.book_id WHERE r.status IN ('cancelled', 'failed') ORDER BY at DESC LIMIT 10`).all() as Raw[];
  for (const run of partial) {
    if (Number(run.nodes) === 0) continue;
    recovery.push({ kind: 'partial_run', id: String(run.id), title: `分析运行 · ${String(run.title)}`, detail: `${STATUS[String(run.status)]} · 保留 ${Number(run.nodes)} 张已写好的卡片`, at: String(run.at ?? ''), bookId: String(run.book_id), runId: String(run.id) });
  }

  return { recent: recent.slice(0, limit), recovery };
}
