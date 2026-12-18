import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it, expect, afterEach } from 'vitest';
import { scrubTopic, topicContext } from '@inkframe/core';
import { TopicPersonasSchema, type Topic, type TopicRequest, type TopicSource, type TopicStart } from '@inkframe/shared';
import { readPersonas, savePersonas } from '../src/services/topicPersonas';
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
  const prompts: string[] = [];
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
  async function ask(topic: Topic, text: string, task: 'reply' | 'organize' = 'reply', during?: () => void, signal?: AbortSignal, persona?: TopicRequest['persona']) {
    return runTopic(repos,topic.id, { ...provider, task, persona, turnId: topic.turns.at(-1)!.id, revision: topic.revision },signal,async req => {
      sent.push(JSON.stringify(req.messages));
      prompts.push(req.system ?? '');
      during?.();
      return { text, toolCalls: [], usage: { tokensIn: 1, tokensOut: 2 } };
    });
  }
  function source(topic: Topic, item = topic.turns[0]!.id): TopicSource {
    return sourceNow(repos,{ kind: 'topic', id: topic.id, item, stamp: '', title: '', excerpt: '', attribution: '' })!;
  }
  return { repos, dir, start, configure, ask, sent, source, prompts };
}

describe('交谈与整理', () => {
  it('自定义角色仅随回复发送，切换和删除后旧署名保留，过期请求不会误发',async () => {
    const { repos,configure,start,ask,sent,prompts } = setup();
    await configure();
    const item = { id:randomUUID(),name:'小潮',style:'运动场解说员',sample:'冲过终点！' };
    const other = { id:randomUUID(),name:'小湖',style:'保密的另一种口吻',sample:'' };
    const empty = readPersonas(repos);
    expect(TopicPersonasSchema.safeParse({ ...empty,items:[{ ...item,name:' 墨团 ' }] }).success).toBe(false);
    expect(TopicPersonasSchema.safeParse({ ...empty,items:[item,{ ...other,name:item.name }] }).success).toBe(false);
    const saved = savePersonas(repos,{ ...empty,items:[item,other] });
    expect(() => savePersonas(repos,empty)).toThrow('角色已修改');
    expect(readPersonas(repos)).toEqual(saved);
    const persona = { id:item.id,revision:saved.revision };
    const first = await ask(start('楼下的自动门修好了。'),'终于！','reply',undefined,undefined,persona);
    expect(first.turns[0]?.personaName).toBe(item.name);
    expect(sent[0]).toContain(item.style);
    expect(sent[0]).toContain(item.sample);
    expect(sent[0]).not.toContain(other.style);
    expect(prompts[0]).not.toContain(item.style);
    const organized = await ask(first,'{"ideas":[],"ties":[],"revise":[]}','organize',undefined,undefined,persona);
    expect(sent[1]).not.toContain(item.style);
    expect(prompts[1]).not.toContain('对话角色');
    savePersonas(repos,{ revision:saved.revision,items:[] });
    const second = start('别开玩笑了，先别问了。',organized);
    await expect(ask(second,'不会发出','reply',undefined,undefined,persona)).rejects.toThrow('角色已修改');
    expect(sent).toHaveLength(2);
    const reply = await ask(second,'好。','reply',undefined,undefined,{ id:'cat' });
    expect(sent[2]).toContain(item.name);
    expect(sent[2]).not.toContain(item.style);
    expect(prompts[2]).toContain('正在只聊聊');
    expect(prompts[2]).toContain('马上收住');
    expect(reply.turns.map(t => t.personaName)).toEqual(['小潮','罐头']);
    await ask(start('换个话题',reply,{ only:true }),'好。');
    expect(sent[3]).not.toMatch(/小潮|罐头|冲过终点/);
  });

  it('只用本次允许的回复调整聊天节奏，避免连续追问、重复安慰和接连举例',async () => {
    const { configure, start, ask, prompts } = setup();
    await configure();
    const first = await ask(start('下班了。'),'换谁都累。想看《合成作品》吗？');
    const second = await ask(start('我想歇会儿。',first),'好。');
    expect(prompts.at(-1)).toContain('上一条已经问过');
    expect(prompts.at(-1)).toContain('不追加联想');
    expect(prompts.at(-1)).toContain('咨询话术');
    const third = await ask(start('重新开始。',second,{ only:true }),'好。');
    expect(prompts.at(-1)).not.toMatch(/上一条已经问过|不追加联想|咨询话术/);
    await ask(start('新事情。',third,{ exclude:[first.turns[0]!.id,third.turns.at(-1)!.id] }),'好。');
    expect(prompts.at(-1)).not.toMatch(/上一条已经问过|不追加联想|咨询话术/);
  });

  it('主动联想有分寸，指定旧回复优先保留，暂停期间只响应当次明确请求', async () => {
    const { configure, start, ask, sent, prompts } = setup();
    await configure();
    const first = await ask(start('灯光从桌缝里漏出来。'),'已经翻面了，光还在催他。');
    expect(prompts[0]).toContain('不等作者问');
    expect(prompts[0]).not.toContain('顺着聊');
    const later = await ask(start('另外一件事',first),'很长的内容'.repeat(1998));
    const replyTo = first.turns[0]!.id;
    const paused = await ask(start('先别问了',later),'好的。');
    const follow = start('有没有相似的新闻事件？',paused,{ replyTo });
    const context = topicContext(follow,follow.turns.at(-1)!);
    expect(context.history.filter(t => t.selected)).toEqual([expect.objectContaining({ id:replyTo, answer:first.turns[0]!.answer })]);
    expect(context.history.some(t => t.id === later.turns[1]!.id)).toBe(false);
    const result = await ask(follow,'新闻线索 · 未联网核实');
    expect(JSON.parse(sent.at(-1)!)).toEqual([
      { role:'user',content:first.turns[0]!.message },
      { role:'assistant',content:'【选中的回复】\n' + first.turns[0]!.answer },
      { role:'user',content:'先别问了' }, { role:'assistant',content:'好的。' },
      { role:'user',content:context.message },
    ]);
    expect(prompts.at(-1)).toContain('正在只聊聊');
    expect(prompts.at(-1)).not.toContain('不等作者问');
    expect(prompts.at(-1)).toContain('未联网核实');
    expect(result.paused).toBe(true);
    expect(result.turns.at(-1)?.organize).toBe(false);
  });

  it('普通聊天直接发送用户原话，未开启整理时不把此前自动分析塞回对话',async () => {
    const { configure, start, ask, sent } = setup();
    await configure();
    const first = await ask(start('下雨了。'),'带伞没？');
    const organized = await ask(first,JSON.stringify({ ideas:[{ kind:'feeling',body:'未经确认的推测' }],ties:[] }),'organize');
    const next = await ask(start('带了，在包里。',organized,{ organize:false }),'那就好。');
    expect(JSON.parse(sent.at(-1)!)).toEqual([
      { role:'user',content:'下雨了。' }, { role:'assistant',content:'带伞没？' }, { role:'user',content:'带了，在包里。' },
    ]);
    expect(next.turns.at(-1)?.done).toBe(true);
  });

  it('倾诉后明确要建议时，及时切回直接回答',async () => {
    const { configure, start, ask, prompts } = setup();
    await configure();
    const first = await ask(start('我心里没底，明天还得等。'),'等消息最磨人了。');
    expect(prompts.at(-1)).toContain('若对方有具体请求');
    await ask(start('我还是担心，给我一个建议吧。',first),'可以先约好回复时间。');
    expect(prompts.at(-1)).not.toContain('若对方有具体请求');
  });

  it('话题切换只接受已配置的模型，不改默认值，整理不切换来源',async () => {
    const { configure, repos, start } = setup();
    await configure();
    const models = ['test','other'].map(id => ({ id,displayName:id,contextWindow:null }));
    repos.sources.update('fake',{ models });
    repos.sources.insert({ id:'other',name:'alt',baseUrl:'https://example.invalid',protocol:'openai-chat',models });
    const initial = start('今天放晴了。');
    const input = { ...provider,turnId:initial.turns[0]!.id,revision:initial.revision,task:'reply' as const };
    await expect(runTopic(repos,initial.id,{ ...input,modelId:'unknown' })).rejects.toThrow(/模型已不可用/);
    const reply = await runTopic(repos,initial.id,{ ...input,modelId:'other' },undefined,async req => ({
      text:req.model, toolCalls:[],usage:{ tokensIn:1,tokensOut:1 },
    }));
    expect(reply.turns[0]?.answer).toBe('other');
    expect(JSON.parse(repos.settings.getAll().defaultModelRef!)).toEqual(provider);
    await expect(runTopic(repos,reply.id,{ ...input,revision:reply.revision,task:'organize',sourceId:'other',modelId:'other' })).rejects.toThrow(/切回/);
  });

  it('联想不能绕过发送范围、分支、一次性摘录和重试前的排除', async () => {
    const { configure, start, ask, source, repos, sent } = setup();
    await configure();
    const note = start('一次性测试摘录',undefined,{ chat:false });
    const first = await ask(start('观察',undefined,{ purpose:'plan' }),'第一轮');
    const replyTo = first.turns[0]!.id;
    const second = await ask(start('带材料',first,{ sources:[source(note)] }),'受限');
    const restricted = second.turns[1]!.id;
    for (const options of [{ only:true },{ exclude:[replyTo] },{ from:restricted },{ branch:'其他' },{ replyTo:restricted }]) {
      expect(() => start('联想',second,{ replyTo, ...options })).toThrow(/所选回复/);
    }
    const follow = start('联想',second,{ replyTo });
    const changed = changeTopic(repos,follow.id,follow.revision,{ op:'exclude',id:replyTo,value:true });
    await expect(ask(changed,'不能发送')).rejects.toThrow(/所选回复/);
    expect(sent).toHaveLength(2);
  });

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
