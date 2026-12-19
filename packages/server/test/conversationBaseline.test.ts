import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recallCandidates, recallIntent, topicContext } from '@inkframe/core';
import type { Repos } from '@inkframe/db';
import { completeChat, type ChatMessage, type ChatRequest } from '../src/providers/chat';
import { editorOnly } from '../src/services/authorship';
import { waitAction } from '../src/services/conversation';
import { localMemory, warmRecallIndex } from '../src/services/topicRecall';
import { startTurn } from '../src/services/topics';
import { distractions, histories, scenes, selectionChecks } from './conversationCases';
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
      // 对授权和发送内容设断言，对回答的好坏留给独立评审。
      if (['02','07','08','09','11'].includes(scene.id)) {
        const selected = i === 0 && ['07','08','11'].includes(scene.id);
        expect(refs.map(r => r.message)).toEqual(selected ? [histories[scene.id]!.at(-1)] : []);
      }
      if (scene.id === '12') {
        expect(refs).toHaveLength(0);
        if (i === 1) {
          expect(first[0]!.content).toContain(editorOnly);
          expect(last.answer).toContain('正文留给你写');
          expect(last.answer).not.toContain(note);
        } else expect(last.answer).toBe(note);
      }
      rows.push([scene.id + (i ? '乙' : '甲'),refs.length,calls.length,
        String(first[0]!.content).includes(waitAction) ? '有' : '无'].join('  '));
    }
  }
  expect(rows).toHaveLength(24);
  if (report) console.log(['合成回放 · 0 次外发','题号  旧话数  模拟请求数  允许留白',...rows].join('\n'));
}));

it('同一前情下比较不回想、只选目标和加入干扰后的实际检索', () => withReplay(mockProvider,async repos => {
  for (const scene of scenes.filter(s => ['07','11'].includes(s.id))) {
    const target = histories[scene.id]!.at(-1)!;
    for (const mode of ['无旧话','指定','检索'] as const) {
      const {input,view} = prepare(repos,scene,scene.next[0],mode);
      const selected = (view.recalled ?? []).map(r => r.message);
      const {calls,complete} = receiver();
      await reply(repos,startTurn(repos,input),model,complete);
      expect(selected).toEqual(mode === '无旧话' ? [] : [target]);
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
    expect(attached).toBe(false);
    const {calls,complete} = receiver();
    await reply(repos,startTurn(repos,input),model,complete);
    expect(calls[0]!.at(-1)?.content).toContain(message);
    expect(JSON.stringify(calls[0]).includes(confirmed)).toBe(attached);
    if (report) console.log(message,attached ? '附带旧话' : '未附带旧话');
  }
}));

it('新事件对照旧排序和当前选材，拒绝时不读原话，引用台词仍能聊', () => withReplay(mockProvider,async repos => {
  const rows = [];
  for (const scene of selectionChecks) {
    const source = seed(repos,scene.old);
    authorize(repos,[source.id]);
    for (const [i,message] of scene.next.entries()) {
      const input = inputFor(message,seed(repos,scene.opening,'然后呢？'),true);
      const expected = !i && ['R2','R3'].includes(scene.id);
      const now = startTurn(repos,input,true);
      const turn = now.turns.at(-1)!;
      const memory = localMemory(repos);
      const base = recallCandidates([source],memory,now,turn,topicContext(now,turn),'baseline');
      const get = vi.spyOn(repos.topics,'get');
      try {
        const view = preview(repos,input);
        const {calls,complete} = receiver();
        const saved = await reply(repos,startTurn(repos,input),model,complete);
        expect(view.recalled?.map(t=>t.message) ?? [],message).toEqual(expected ? [scene.old] : []);
        expect(saved.turns.at(-1)?.recalled?.length ?? 0).toBe(Number(expected));
        for (const request of calls) expect(JSON.stringify(request).includes(scene.old)).toBe(expected);
        expect(calls[0]!.at(-1)?.content).toContain(message);
        const skip = recallIntent(message) === 'skip';
        if (skip) expect(get).not.toHaveBeenCalledWith(source.id);
        expect(localMemory(repos)).toEqual(memory);
        rows.push([scene.id + (i ? '乙' : '甲'),skip ? '不查' : base.length,view.recalled?.length ?? 0,calls.length].join('  '));
      } finally { get.mockRestore(); }
    }
  }
  if (report) console.log(['新事件 · 两版共用本轮拒绝检查','题号  旧排序  当前附带  模拟请求',...rows].join('\n'));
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

it('同一话题里拒绝和重开查找都不改授权，正式撤权后主动查找也不能外发', () => withReplay(mockProvider,async repos => {
  const source = seed(repos,'我在小码头碰见的那只白猫叫泡泡。');
  authorize(repos,[source.id]);
  const settings = repos.settings.getAll().topicMemory;
  let current = seed(repos,'又经过那个小码头了。');
  const ask = async (message:string,attached:boolean) => {
    const input = inputFor(message,current,true);
    const view = preview(repos,input);
    const {calls,complete} = receiver();
    current = await reply(repos,startTurn(repos,input),model,complete);
    expect(!!view.recalled?.length).toBe(attached);
    for (const request of calls) expect(JSON.stringify(request).includes('泡泡')).toBe(attached);
  };
  await ask('以后不要再提以前的事。',false);
  await ask('我以前说过一件跟小码头的白猫有关的事。',false);
  await ask('那只白猫的名字，这次先不翻了。',false);
  await ask('你能从我以前说过的话里找到名字吗？',true);
  expect(repos.settings.getAll().topicMemory).toBe(settings);
  authorize(repos,[]);
  await ask('帮我找找上次说的小码头那只白猫。',false);
}));

async function measure(repos:Repos,count:number) {
  const scene = scenes.find(s => s.id === '07')!;
  const target = seed(repos,histories['07']![0]);
  const previous = seed(repos,scene.opening,scene.answer);
  const allowed = [target.id];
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
  const old = new Set(allowed);
  const get = repos.topics.get.bind(repos.topics);
  let reads = 0;
  repos.topics.get = id => {
    if (old.has(id)) reads++;
    return get(id);
  };
  authorize(repos,allowed);
  const started = performance.now();
  const page = repos.topics.directory({});
  const paged = performance.now();
  expect(page.items).toHaveLength(Math.min(count+1,40));
  expect(!!page.next).toBe(count+1 > 40);
  // 万级测试只读首屏，避免仅为了测量旧路径就在内存中同时解码几十万轮发言。
  if (count <= 1000) expect(repos.topics.list()).toHaveLength(count+1);
  const listed = performance.now();
  repos.topics.list = () => { throw new Error('回想不能调用全量列表'); };
  const progress = await warmRecallIndex(repos);
  const warmed = performance.now();
  const initialReads = reads;
  expect(progress).toEqual({ready:count,total:count});
  expect(initialReads).toBe(count);
  const input = inputFor(scene.next[0],previous,true);
  reads = 0;
  const view = preview(repos,input);
  const previewReads = reads;
  expect(previewReads).toBeLessThanOrEqual(12);
  const times:number[] = [];
  for (let i=0; i<(report ? 20 : 1); ++i) {
    reads = 0;
    const start = performance.now();
    const again = preview(repos,input);
    times.push(performance.now()-start);
    expect(reads).toBeLessThanOrEqual(12);
    expect(again.recalled).toEqual(view.recalled);
  }
  times.sort((a,b)=>a-b);
  const pending = startTurn(repos,input);
  reads = 0;
  const answering = performance.now();
  const {calls,complete} = receiver();
  const saved = await reply(repos,pending,model,complete);
  const ended = performance.now();
  const replyReads = reads;
  const rank = (view.recalled ?? []).findIndex(r => r.topicId === target.id)+1;
  expect(rank).toBe(1);
  expect(view.recalled).toHaveLength(1);
  expect(replyReads).toBeLessThanOrEqual(12);
  expect(saved.turns.at(-1)?.recalled ?? []).toEqual((view.recalled ?? []).map(({topicId,turnId}) => ({topicId,turnId})));
  const original = target.turns[0]!.message;
  expect(JSON.stringify(calls[0])).toContain(original);

  // 新开一段带人际复核的同类情境。只撤销目标，保留千条干扰项，核对重试不会重建整库。
  const probe = startTurn(repos,inputFor('我的朋友一来电话，我就得马上下楼。',undefined,true));
  let n = 0;
  const review = receiver(() => { if (++n === 2) authorize(repos,allowed.slice(1)); });
  reads = 0;
  await expect(reply(repos,probe,model,review.complete)).rejects.toThrow(/授权已变化/);
  const reviewReads = reads;
  expect(reviewReads).toBeLessThanOrEqual(12);
  expect(review.calls).toHaveLength(2);
  for (const request of review.calls) expect(JSON.stringify(request)).toContain(original);
  expect(repos.topics.get(probe.id)).toEqual(probe);
  const retry = receiver();
  reads = 0;
  await reply(repos,probe,model,retry.complete);
  expect(reads).toBeLessThanOrEqual(12);
  expect(JSON.stringify(retry.calls)).not.toContain(original);
  if (report) console.log({旧话题:count,存储:count > 1000 ? '临时磁盘' : '内存',
    首屏毫秒:Math.round(paged-started),全列表毫秒:count <= 1000 ? Math.round(listed-paged) : '未测',
    初建毫秒:Math.round(warmed-listed),初建读取:initialReads,预览读取:previewReads,
    热预览P95毫秒:Number(times[Math.ceil(times.length*0.95)-1]!.toFixed(2)),回复读取:replyReads,
    模拟回复毫秒:Math.round(ended-answering),初答含复核读取:reviewReads,撤权重试读取:reads,目标位置:rank,
    进程峰值MiB:Math.round(process.resourceUsage().maxRSS/1024),
    数据库MiB:Math.round(Number(repos.db.pragma('page_count',{simple:true}))*Number(repos.db.pragma('page_size',{simple:true}))/1024/1024)});
}

const scale = Number(process.env.INKFRAME_RECALL_SCALE ?? 0);
if (report && ![0,10000,50000].includes(scale)) throw new Error('INKFRAME_RECALL_SCALE 仅支持 10000 或 50000。');
const sizes = report ? [1,1000,...(scale ? [scale] : [])] : [1,10];
it.each(sizes)('获准的旧话题有 %i 个时，分别测目录、初建、热预览、模拟回复、复核与重试', async count => {
  if (count <= 1000) return withReplay(mockProvider,repos=>measure(repos,count));
  const dir = mkdtempSync(join(tmpdir(),'inkframe-recall-'));
  try { await withReplay(mockProvider,repos=>measure(repos,count),join(dir,'replay.db')); }
  finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
},600000);
