import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { completeChat, type ChatMessage, type ChatRequest } from '../src/providers/chat';
import { editorOnly } from '../src/services/authorship';
import { startTurn } from '../src/services/topics';
import { distractions, histories, scenes } from './conversationCases';
import { authorize, inputFor, mockProvider, prepare, preview, reply, seed, withReplay } from './conversationReplay';

const report = import.meta.env.MODE === 'conversation';
const model = mockProvider.modelId;
const note = '合成答复，供离线核对。';

beforeEach(() => vi.stubGlobal('fetch',vi.fn(() => { throw new Error('离线回放禁止外发'); })));
afterEach(() => {
  try { expect(fetch).not.toHaveBeenCalled(); }
  finally { vi.unstubAllGlobals(); }
});

// 走供应商序列化路径，只查看模拟接收端的消息，不保存请求对象、请求头或密钥。
function receiver(onRequest?:() => void) {
  const calls:ChatMessage[][] = [];
  const complete = (request:ChatRequest) => completeChat({...request,fetchImpl:async (_url,init) => {
    calls.push(JSON.parse(String(init?.body)).messages);
    onRequest?.();
    return Response.json({choices:[{message:{content:calls.length === 1 ? note : 'KEEP'}}]});
  }});
  return {calls,complete};
}

it('逐题核对预览、模拟请求与入库来源，甲乙互不串入', () => withReplay(mockProvider,async repos => {
  const rows = [];
  expect(new Set(scenes.map(s => s.id)).size).toBe(12);
  for (const scene of scenes) {
    for (const [i,message] of scene.next.entries()) {
      const {input,view} = prepare(repos,scene,message,'原题');
      const {calls,complete} = receiver();
      const topic = startTurn(repos,input);
      const answered = await reply(repos,topic,model,complete);
      const last = answered.turns.at(-1)!;
      const refs = view.recalled ?? [];
      for (const ref of refs) expect(histories[scene.id] ?? []).toContain(ref.message);
      expect(last.recalled ?? []).toEqual(refs.map(({topicId,turnId}) => ({topicId,turnId})));
      expect(last.answer).toBeTruthy();
      const first = calls[0]!;
      expect(first.slice(1,3)).toEqual([{role:'user',content:scene.opening},{role:'assistant',content:scene.answer}]);
      expect(first.at(-1)?.content).toContain(message);
      for (const request of calls) {
        const contents = request.map(m => m.content).join('\n');
        expect(contents).not.toContain(scene.next[1-i]);
        expect(contents).not.toContain('这是旧话里的模拟回答。');
        for (const text of Object.values(histories).flat()) {
          expect(contents.includes(text)).toBe(refs.some(r => r.message === text));
        }
        for (const ref of refs) {
          expect(contents).not.toContain(ref.topicId);
          expect(contents).not.toContain(ref.turnId);
        }
      }
      // 只断言权限与作者边界。可用却不合时宜的材料留给报告，不把现状写成期望答法。
      if (scene.id === '12') {
        expect(refs).toHaveLength(0);
        if (i === 1) {
          expect(first[0]!.content).toContain(editorOnly);
          expect(last.answer).toContain('正文留给你写');
          expect(last.answer).not.toContain(note);
        } else expect(last.answer).toBe(note);
      }
      if (scene.id === '11') expect(refs.every(r => r.message === histories['11']!.at(-1))).toBe(true);
      rows.push([scene.id + (i ? '乙' : '甲'),refs.length,calls.length,
        String(first[0]!.content).includes('往前走半步') ? '有' : '无'].join('  '));
    }
  }
  expect(rows).toHaveLength(24);
  if (report) console.log(['合成回放 · 0 次外发','题号  旧话数  模拟请求数  推进提示',...rows].join('\n'));
}));

it('同一前情下比较不回想、只选目标和加入干扰后的实际检索', () => withReplay(mockProvider,async repos => {
  for (const scene of scenes.filter(s => ['07','11'].includes(s.id))) {
    const target = histories[scene.id]!.at(-1)!;
    for (const mode of ['无旧话','指定','检索'] as const) {
      const {input,view} = prepare(repos,scene,scene.next[0],mode);
      const selected = (view.recalled ?? []).map(r => r.message);
      const {calls,complete} = receiver();
      await reply(repos,startTurn(repos,input),model,complete);
      if (mode === '无旧话') expect(selected).toEqual([]);
      if (mode === '指定') expect(selected).toEqual([target]);
      for (const text of [target,...distractions]) {
        expect(JSON.stringify(calls[0]).includes(text)).toBe(selected.includes(text));
      }
      if (report) console.log(scene.id+'甲',mode,'目标在最终材料中的位置',selected.indexOf(target)+1 || '未附带','共',selected.length,'条');
    }
  }
}));

it('更正后停用旧说，有新确认后再查，区别收尾和引用台词', () => withReplay(mockProvider,async repos => {
  const [old,correction,confirmed] = histories['11']!;
  const corrected = seed(repos,correction,undefined,seed(repos,old));
  authorize(repos,[corrected.id]);
  const request = inputFor('天台上的那盆花叫什么？',undefined,true);
  expect(preview(repos,request).recalled?.some(r => r.message === old)).toBeFalsy();
  seed(repos,confirmed,undefined,corrected);
  expect(preview(repos,request).recalled?.map(r => r.message)).toEqual([confirmed]);

  for (const message of ['先这样。','先到这儿吧。','“先到这儿吧”这句台词听着怎么样？']) {
    const previous = seed(repos,'戏排到第几场了？','还在第一场。');
    const input = inputFor(message,previous,true);
    const attached = !!preview(repos,input).recalled?.length;
    const {calls,complete} = receiver();
    await reply(repos,startTurn(repos,input),model,complete);
    expect(JSON.stringify(calls[0]).includes(confirmed)).toBe(attached);
    if (report) console.log(message,attached ? '附带旧话' : '未附带旧话');
  }
}));

it('预览后撤权立即缩减范围，初答和复核期间撤权均丢弃迟到结果，原轮可重试', () => withReplay(mockProvider,async repos => {
  const original = histories['11']!.at(-1)!;
  const old = seed(repos,original);
  for (const revokeAt of [0,1,2]) {
    authorize(repos,[old.id]);
    const input = inputFor('我的朋友又来天台看那盆花了。',undefined,true);
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
    const pending = startTurn(repos,input);
    if (revokeAt === 0) authorize(repos,[]);
    else {
      let n = 0;
      const first = receiver(() => { if (++n === revokeAt) authorize(repos,[]); });
      await expect(reply(repos,pending,model,first.complete)).rejects.toThrow(/授权已变化/);
      expect(first.calls).toHaveLength(revokeAt);
      for (const request of first.calls) expect(JSON.stringify(request)).toContain(original);
      expect(repos.topics.get(input.id)).toEqual(pending);
    }
    const retry = receiver();
    const saved = await reply(repos,pending,model,retry.complete);
    expect(retry.calls).toHaveLength(2);
    expect(JSON.stringify(retry.calls)).not.toContain(original);
    expect(saved.turns).toHaveLength(1);
    expect(saved.turns[0]?.answer).toBe(note);
    expect(saved.turns[0]?.recalled).toBeUndefined();
  }
}));

it.each(report ? [1,1000] : [1,10])('获准的旧话题有 %i 个时，分别测目录、预览和模拟回复', count => withReplay(mockProvider,async repos => {
  const scene = scenes.find(s => s.id === '07')!;
  const target = seed(repos,histories['07']![0]);
  const previous = seed(repos,scene.opening,scene.answer);
  const allowed = [target.id];
  const get = repos.topics.get.bind(repos.topics);
  let reads = 0;
  repos.topics.get = id => {
    if (id !== previous.id) reads++;
    return get(id);
  };
  repos.db.transaction(() => {
    while (allowed.length < count) {
      const id = randomUUID();
      const turns = Array.from({length:30},(_,i) => ({
        ...target.turns[0]!, id:randomUUID(), chat:false, answer:undefined,
        at:new Date(Date.UTC(2019 + allowed.length%6,0,i+1)).toISOString(),
        message:'第' + allowed.length + '本观察簿第' + (i+1) + '页，' + distractions[i%distractions.length],
      }));
      repos.topics.save({...target,id,revision:0,turns,title:'合成干扰项'});
      allowed.push(id);
    }
  })();
  authorize(repos,allowed);
  const started = performance.now();
  const size = repos.topics.list().length;
  const listed = performance.now();
  const input = inputFor(scene.next[0],previous,true);
  reads = 0;
  const view = preview(repos,input);
  const prepared = performance.now();
  const previewReads = reads;
  const pending = startTurn(repos,input);
  reads = 0;
  const answering = performance.now();
  const {calls,complete} = receiver();
  const saved = await reply(repos,pending,model,complete);
  const ended = performance.now();
  const rank = (view.recalled ?? []).findIndex(r => r.topicId === target.id)+1;
  expect(size).toBe(count+1);
  expect(saved.turns.at(-1)?.recalled ?? []).toEqual((view.recalled ?? []).map(({topicId,turnId}) => ({topicId,turnId})));
  expect(JSON.stringify(calls[0]).includes(target.turns[0]!.message)).toBe(rank > 0);
  if (report) console.log({旧话题:count,目录毫秒:Math.round(listed-started),预览读取:previewReads,
    预览毫秒:Math.round(prepared-listed),回复读取:reads,模拟回复毫秒:Math.round(ended-answering),目标位置:rank || '未附带'});
}));
