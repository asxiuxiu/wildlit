import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_LENSES, getNodeType, getRelationType } from '@inkframe/core';
import { EXPERIMENTS, ReflectionDetailSchema, type ReflectionInput } from '@inkframe/shared';
import { buildFullPrompt } from '../src/agent/harness/prompt';
import { buildFeedbackPrompt } from '../src/agent/practice/feedbackPrompt';
import { bootstrap } from '../src/main';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { commitInspection, inspectFile } from '../src/services/library';
import { createAttempt, createExercise, exerciseDraft, getExercise } from '../src/services/practice';
import { discussReflection, locatePassage, reflectionDetail, saveReflection } from '../src/services/reflections';
import { buildExport, importExport, writeExport } from '../src/workspace/exporter';
import { getRecords } from '../src/services/records';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); setSecretsBackend(null); });
const note: ReflectionInput = { kind: 'material', origin: 'life', title: '称呼变了', body: '一次私下的谈话', tags: ['身份'], application: '', exception: '', change: '', stance: 'open', connections: [] };
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-reflection-'));
  const boot = bootstrap(dir);
  cleanups.push(() => { boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const book = (name: string) => {
    const data = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic', name), charset: 'auto' });
    return commitInspection(boot.ctx, data.token, data.chapters).bookId;
  };
  return { repos: boot.ctx.repos, dir, book };
}

describe('从作品到我的思考', () => {
  it.each(['humanity', 'theme', 'society', 'voice'])('%s 按角度细读，不要求追读效果或固定关系配额', key => {
    const lens = BUILTIN_LENSES.find(item => item.key === key)!;
    const prompt = buildFullPrompt({ lens, chapterFrom: 1, chapterTo: 1, totalChars: 400, bookTitle: '合成作品', depth: 'deep' });
    expect(prompt.system).not.toContain('被什么拉住');
    expect(prompt.messages.at(-1)!.content).toContain('另一种解释');
    expect(lens.evidencePolicy).toBe('required');
    for (const type of lens.nodeTypes) {
      const def = getNodeType(type)!;
      expect(def.question).toContain('？');
      expect(def.attrsSchema.safeParse({ observation: '他鞠了一躬' }).success).toBe(false);
    }
    for (const type of lens.relationTypes) expect(getRelationType(type)?.guide).toBeTruthy();
  });

  it('允许悬而未决、互相引用和反例；修订保留旧读法和当时的来源，不覆盖冲突', () => {
    const { repos } = setup();
    const first = saveReflection(repos, { ...note, body: '' });
    const other = saveReflection(repos, { ...note, title: '也可能是在保护旁人', connections: [{ ...repos.reflections.material('reflection', first.id)!, relation: 'challenges' }] });
    expect(reflectionDetail(repos, first.id).related[0]?.id).toBe(other.id);
    const next = saveReflection(repos, { ...note, change: '听见了另一方的理由', stance: 'revise' }, first.id, 1);
    expect(next.revision).toBe(2);
    expect(() => saveReflection(repos, note, first.id, 1)).toThrow(/变化/);
    expect(repos.reflections.remove(first.id, 1)).toBe(false);
    expect(reflectionDetail(repos, first.id).history).toEqual([first]);
    expect(repos.reflections.search('身份', 'reflection')).toHaveLength(2);
    expect(() => saveReflection(repos, { ...note, connections: [{ ...repos.reflections.material('reflection', first.id)!, relation: 'supports' }] }, first.id, 2)).toThrow(/自身/);
    expect(repos.reflections.remove(first.id, 2)).toBe(true);
    const detail = ReflectionDetailSchema.parse(reflectionDetail(repos, other.id));
    expect(detail.sources).toEqual([null]);
    expect(detail.current.connections[0]).toMatchObject({ title: first.title, excerpt: '', relation: 'challenges' });
    expect(getRecords(repos).recent.some(item => item.id === other.id)).toBe(true);
  });

  it('两本书不同段落的摘录可对照。绝对文本偏移不随导入后的段号平移，重复引文不猜位置', () => {
    const { repos, dir, book } = setup();
    const ids = ['utf8-5ch.txt', 'gb18030-5ch.txt'].map(book);
    const passages = ids.map(bookId => {
      const chapter = repos.chapters.list(bookId)[0]!;
      const text = repos.contents.getText(bookId)!;
      const blocks = repos.blocks.range(bookId, chapter.startBlock, chapter.endBlock);
      const block = blocks.find(item => item.length > 50)!;
      const quote = text.slice(block.offset, block.offset + block.length).trim();
      const located = locatePassage(repos, { bookId, chapter: 1, quote })!;
      expect(located.blockId).toBe(block.id);
      expect(text.slice(block.offset + located.charStart, block.offset + located.charEnd)).toBe(quote);
      return { ...located.material, relation: 'contrast' as const };
    });
    expect(locatePassage(repos, { bookId: ids[0]!, chapter: 1, quote: '像有人在数着什么' })).toBeNull();
    const saved = saveReflection(repos, { ...note, connections: passages });
    const term = passages[0]!.excerpt.slice(0, 8);
    expect(repos.reflections.search(term, 'reflection').map(item => item.id)).toContain(saved.id);
    expect(repos.reflections.search(term, 'passage').map(item => item.id)).toContain(passages[0]!.id);
    saveReflection(repos, { ...note, connections: passages });
    expect(repos.reflections.search('', 'passage')).toHaveLength(2);
    expect(repos.reflections.list(1)).toHaveLength(1);
    const scoped = buildExport(repos.db, { appVersion: 'test', bookId: ids[0]! });
    expect(scoped.tables.reflection).toHaveLength(0);
    const plan = repos.plans.save({ title: '练笔', cards: [{ id: randomUUID(), type: 'theme', title: '称呼', notes: '', chapter: null, materials: passages }], links: [] })!;
    const file = writeExport(repos.db, { appVersion: 'test', exportDir: dir, format: 'json' });
    const target = setup();
    importExport(target.repos.db, file.path, () => undefined);
    expect(reflectionDetail(target.repos, saved.id).sources.map(link => link?.excerpt)).toEqual(passages.map(item => item.excerpt));
    expect(target.repos.plans.get(plan.id)?.cards[0]?.materials).toHaveLength(2);
  });

  it('讨论只读本版与勾选的内容，AI 回复分开存，拒绝迟到的写入', async () => {
    const { repos } = setup();
    const source = saveReflection(repos, { ...note, title: '不应自动发送' });
    const content = { ...note, connections: [{ ...repos.reflections.material('reflection', source.id)!, relation: 'contrast' as const }] };
    const record = saveReflection(repos, content);
    const provider = { sourceId: 'fake', modelId: 'test' };
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('fake', 'fake');
    setSecretsBackend(backend);
    repos.sources.insert({ id: 'fake', name: 'fake', baseUrl: 'https://example.invalid', protocol: 'openai-chat', models: [] });
    repos.settings.putMany({ defaultModelRef: JSON.stringify(provider) });
    const input = { ...provider, revision: 1, includeSources: false, includeHistory: false, message: '你怎么看？', mode: 'challenge' as const };
    const result = { text: '也许他面对另一种压力？', toolCalls: [], usage: { tokensIn: 1, tokensOut: 2 } };
    let sent = '';
    await discussReflection(repos, record.id, input, async req => { sent = JSON.stringify(req.messages); return result; });
    expect(sent).not.toContain(source.title);
    expect(repos.reflections.get(record.id)).toEqual(record);
    await discussReflection(repos, record.id, { ...input, includeSources: true, includeHistory: true }, async req => { sent = JSON.stringify(req.messages); return result; });
    expect(sent).toContain(source.title);
    expect(sent).toContain(result.text);
    await expect(discussReflection(repos, record.id, input, async () => { saveReflection(repos, note, record.id, 1); return result; })).rejects.toThrow(/变化/);
    expect(reflectionDetail(repos, record.id).dialogue).toHaveLength(2);
    expect(repos.reflections.remove(record.id, 2)).toBe(true);
    expect(repos.reflections.dialogue(record.id)).toEqual([]);
  });

  it('六种实验有不同目标，拒绝覆盖、预填和过期材料，默认反馈不夹带私密正文', () => {
    const { repos } = setup();
    const record = saveReflection(repos, note);
    const goals = new Set<string>();
    for (const sourceId of Object.keys(EXPERIMENTS)) {
      const draft = exerciseDraft(repos, { sourceKind: 'lens', sourceId, reflectionId: record.id });
      goals.add(draft.spec.goal);
      expect(draft.spec.artifactKind).toBe('prose');
      expect(draft.spec.constraints.forbidden).toEqual([]);
      const input = { sourceKind: 'lens' as const, sourceId, spec: draft.spec };
      const { exerciseId } = createExercise(repos, input);
      expect(() => createAttempt(repos, exerciseId, { paragraphs: ['AI 代写'] })).toThrow(/空白/);
      createAttempt(repos, exerciseId);
      const exercise = getExercise(repos, exerciseId);
      expect(exercise.source.summary).toContain(note.body);
      const prompt = buildFeedbackPrompt({ kind: 'prose', spec: exercise.spec, source: exercise.source, hard: [], content: { paragraphs: ['他关上门。'] } });
      expect(prompt.user).not.toContain(note.body);
      expect(prompt.system).toContain('不得评判用户的价值观');
      expect(() => createExercise(repos, { ...input, spec: { ...input.spec, reflectionRevision: 9 } })).toThrow(/新版本/);
    }
    expect(goals.size).toBe(6);
  });
});
