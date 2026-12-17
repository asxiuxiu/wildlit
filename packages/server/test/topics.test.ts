import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it, expect, afterEach } from 'vitest';
import { scrubTopic, topicContext } from '@inkframe/core';
import type { Topic, TopicSource, TopicStart } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { changeTopic, runTopic, sourceNow, startTurn } from '../src/services/topics';
import { buildExport, writeExport, importExport } from '../src/workspace/exporter';
import { mergeRows } from '../src/sync/merge';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); setSecretsBackend(null); });
const provider = { sourceId: 'fake', modelId: 'test' };
function setup() {
  const dir = mkdtempSync(join(tmpdir(),'inkframe-topics-'));
  const boot = bootstrap(dir);
  cleanups.push(() => { boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const repos = boot.ctx.repos;
  const sent: string[] = [];
  async function configure() {
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('fake','fake');
    setSecretsBackend(backend);
    repos.sources.insert({ id: 'fake', name: 'fake', baseUrl: 'https://example.invalid', protocol: 'openai-chat', models: [] });
    repos.settings.putMany({ defaultModelRef: JSON.stringify(provider) });
  }
  function start(message: string, topic?: Topic, options?: Partial<TopicStart>) {
    return startTurn(repos, { id: topic?.id ?? randomUUID(), turnId: randomUUID(), revision: topic?.revision ?? 0, purpose: topic?.purpose ?? 'collect',
      message, chat: true, branch: '', organize: true, mode: 'follow', sources: [], exclude: [], only: false, ...options });
  }
  async function ask(topic: Topic, text: string, task: 'reply' | 'organize' = 'reply', during?: () => void, signal?: AbortSignal) {
    return runTopic(repos,topic.id, { ...provider, task, turnId: topic.turns.at(-1)!.id, revision: topic.revision },signal,async req => {
      sent.push(JSON.stringify(req.messages));
      during?.();
      return { text, toolCalls: [], usage: { tokensIn: 1, tokensOut: 2 } };
    });
  }
  function source(topic: Topic, item = topic.turns[0]!.id): TopicSource {
    return sourceNow(repos,{ kind: 'topic', id: topic.id, item, stamp: '', title: '', excerpt: '', attribution: '' })!;
  }
  return { repos, dir, start, configure, ask, sent, source };
}

describe('交谈与整理', () => {
  it('离线保存原话，单书不含私事，全局可读且导入保留原轮', () => {
    const { start, repos, dir, sent } = setup();
    const topic = start('他把手机扣了过去。',undefined,{ chat: false });
    expect(sent).toEqual([]);
    expect(repos.topics.get(topic.id)).toEqual(topic);
    repos.books.insert({ id: 'none', title: '合成书', sourcePath: null, charset: 'utf-8', sourceSha256: '0'.repeat(64), charCount: 0, importedAt: new Date().toISOString() });
    expect(buildExport(repos.db,{ appVersion: 'test', bookId: 'none' }).tables.topic).toEqual([]);
    const file = (format: 'json' | 'md') => writeExport(repos.db,{ appVersion: 'test', exportDir: dir, format }).path;
    expect(readFileSync(file('md'),'utf8')).toContain(topic.turns[0]!.message);
    const target = setup();
    importExport(target.repos.db,file('json'),() => undefined);
    expect(target.repos.topics.get(topic.id)).toEqual(topic);
  });

  it('只补整理，去重、严格核对原话，不为作者下结论，纠错后不再携带误读', async () => {
    const { configure, start, repos, ask, sent } = setup();
    await configure();
    const reply = await ask(start('我猜他想安静十分钟'),'误读暗号');
    await expect(ask(reply,'malformed','organize')).rejects.toThrow(/格式/);
    expect(repos.topics.get(reply.id)).toEqual(reply);
    const arranged = await ask(reply,JSON.stringify({ ideas: [
      { kind: 'quote', body: '他在抗议' }, { kind: 'quote', body: '我猜他想安静十分钟' }, { kind: 'possibility', body: '他很孤独' },
    ], ties: [{ from: '2', to: '1', type: 'from', note: '只是一种猜想' }] }),'organize');
    expect(arranged.ideas.map(i => i.origin)).toEqual(['author','ai']);
    expect(arranged.ties).toHaveLength(1);
    expect(await ask(reply,'','organize')).toEqual(arranged);
    expect(sent).toHaveLength(3);
    const second = await ask(start('其实想安静的是我',arranged),'你在说自己。');
    expect(sent.at(-1)).toContain('误读暗号');
    const fixed = await ask(second,JSON.stringify({ ideas: [], ties: [], revise: [arranged.ideas[1]!.id] }),'organize');
    expect(fixed.ideas[1]?.state).toBe('wrong');
    const paused = await ask(start('先别分析了，陪我聊聊',fixed),'好。');
    expect(sent.at(-1)).not.toContain('误读暗号');
    expect(paused.paused).toBe(true);
    expect(paused.turns.at(-1)?.organize).toBe(false);
    expect(start('想聊聊文学',paused).turns.at(-1)?.organize).toBe(false);
  });

  it('取消和版本变化隔离迟到回复', async () => {
    const { repos, start, ask, configure } = setup();
    await configure();
    const first = start('等一等');
    const controller = new AbortController();
    await expect(ask(first,'迟到','reply',() => controller.abort(),controller.signal)).rejects.toThrow(/停止/);
    await expect(ask(first,'旧版','reply',() => start('改口了',first))).rejects.toThrow(/变化/);
    expect(repos.topics.get(first.id)?.turns.map(t => t.answer)).toEqual([undefined,undefined]);
  });

  it('附件和复述只发本轮，撤回删除清除版本和离线设备上的副本', async () => {
    const { repos, start, source, configure, ask, sent } = setup();
    await configure();
    const privateNote = start('秘密紫罗兰947',undefined,{ chat: false });
    const outside = await ask(start('今天',undefined,{ purpose: 'plan' }),'好');
    expect(sent[0]).not.toContain('紫罗兰');
    const withNote = await ask(start('参考这句',outside,{ sources: [source(privateNote)] }),'派生暗号紫罗兰');
    expect(sent.at(-1)).toContain('秘密紫罗兰947');
    const batch = await ask(withNote,JSON.stringify({ ideas: [{ kind: 'possibility',body: '紫罗兰故事' }], ties: [] }),'organize');
    const after = await ask(start('然后呢',batch),'后来');
    expect(sent.at(-1)).not.toContain('紫罗兰');
    const old = buildExport(repos.db,{ appVersion: 'test' }).tables.topic!;
    expect(repos.topics.erase(privateNote.id,1,true,t => scrubTopic(t,privateNote.id))).toBe(true);
    expect(JSON.stringify(repos.topics.list())).not.toContain('紫罗兰');
    const local = { topic_erasure: { [privateNote.id]: { id: privateNote.id, purge: 1 } } };
    const remote = { topic: Object.fromEntries(old.map(r => [String(r.id),r])) };
    const result = mergeRows({ base: {}, local, remote });
    expect(result.merged.topic?.[after.id]).toBeTruthy();
    expect(JSON.stringify(result.merged)).not.toContain('紫罗兰');
    expect(result.merged.topic?.[privateNote.id]).toBeUndefined();
  });

  it('分支只带共同决定和自己的往来，撤销整理保留已采纳项', async () => {
    const { repos, start, configure, ask, sent } = setup();
    await configure();
    const first = start('他不能说谎',undefined,{ chat: false, purpose: 'plan' });
    const decided = changeTopic(repos,first.id,first.revision,{ op: 'change', id: first.ideas[0]!.id, state: 'decided' });
    const a = await ask(start('说谎的代价是失声',decided,{ branch: '甲' }),'还有仪式');
    const b = await ask(start('他选择沉默',a,{ branch: '乙' }),'沉默可以是回答');
    expect(sent.at(-1)).toContain('他不能说谎');
    expect(sent.at(-1)).not.toContain('失声');
    const result = await ask(b,JSON.stringify({ ideas: [{ kind:'possibility', body:'沉默' },{ kind:'question',body:'谁知道？' }], ties: [] }),'organize');
    const keep = changeTopic(repos,result.id,result.revision,{ op:'change',id:result.ideas[1]!.id,state:'decided' });
    const undo = changeTopic(repos,keep.id,keep.revision,{ op:'undo',id:keep.turns.at(-1)!.id });
    expect(undo.ideas.map(i => i.origin)).toEqual(['author','ai']);
    expect(undo.ideas[1]?.state).toBe('decided');
    const only = start('单独聊',undo,{ only:true,branch:'乙' });
    expect(topicContext(only,only.turns.at(-1)!)).toMatchObject({ history:[],board:[] });
  });
});
