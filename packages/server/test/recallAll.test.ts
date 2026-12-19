import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { recallableTurnIds, recallCandidates, topicContext } from '@inkframe/core';
import type { Repos } from '@inkframe/db';
import type { TopicDirectory, TopicMemory } from '@inkframe/shared';
import type { AppContext } from '../src/context';
import { Router, type RouteRequest } from '../src/router';
import { registerTopicRoutes } from '../src/routes/topics';
import { localMemory, recallCount, saveLocalMemory, warmRecallIndex } from '../src/services/topicRecall';
import { changeTopic, startTurn } from '../src/services/topics';
import { inputFor, mockProvider, preview, reply, seed, withReplay } from './conversationReplay';

const original = '天文馆北门那只旧钟的名字是海鸥。';
const question = '能找找我上次说过的天文馆北门的旧钟叫什么吗？';
const recipient = {sourceId:'replay',modelId:mockProvider.modelId,protocol:mockProvider.protocol,baseUrl:mockProvider.baseUrl};
const answer = {text:'海鸥。',toolCalls:[],usage:{tokensIn:1,tokensOut:1}};
const update = (repos:Repos, changes:Partial<TopicMemory>) => saveLocalMemory(repos,{...localMemory(repos),...changes});

describe('一次开启全部普通对话',() => {
  it('默认、仅本机提示、手选和停用都不会自动扩大到新增话题',() => withReplay(mockProvider,async repos => {
    const old = seed(repos,'窗外是连绵的群山。');
    const scan = vi.spyOn(repos.topics,'activeRecallIds');
    const ask = () => preview(repos,inputFor(question,undefined,true)).recalled;
    expect(ask()).toBeUndefined();
    update(repos,{enabled:true,allowed:[old.id]});
    expect(ask()).toBeUndefined();
    update(repos,{recall:[old.id],recipient});
    const added = seed(repos,original);
    expect(ask()).toBeUndefined();
    expect(scan).not.toHaveBeenCalled();
    update(repos,{recallAll:true});
    expect(ask()?.[0]?.topicId).toBe(added.id);
    update(repos,{recallAll:false});
    expect(recallCount(repos,added.id)).toBe(1);
    expect(ask()).toBeUndefined();
    const stopped = update(repos,{recall:[]});
    expect(stopped.recipient).toBeUndefined();
    expect(await warmRecallIndex(repos)).toEqual({ready:0,total:0});
    expect(ask()).toBeUndefined();
  }));

  it('仅初建枚举有效 ID，增量处理新对话、暂停、归档、例外、恢复与删除，不解码整库',() => withReplay(mockProvider,async repos => {
    const old = seed(repos,original);
    const archived = seed(repos,'暂时收起来的材料。');
    const plan = seed(repos,'暂时留在构思里的材料。');
    repos.topics.save({...archived,archived:true});
    repos.topics.save({...plan,purpose:'plan'});
    const n = 128;
    repos.db.transaction(() => { for (let i=0; i<n; i++) seed(repos,'看过的风景，第' + i + '页。'); })();
    const scan = vi.spyOn(repos.topics,'activeRecallIds');
    const get = vi.spyOn(repos.topics,'get');
    vi.spyOn(repos.topics,'list').mockImplementation(()=>{throw new Error('不允许解码全量话题');});
    const settings = update(repos,{recallAll:true,recipient});
    expect(settings.recall).toBeUndefined();
    expect(await warmRecallIndex(repos)).toEqual({ready:n+1,total:n+1});
    expect(get).toHaveBeenCalledTimes(n+1);
    expect(get).not.toHaveBeenCalledWith(archived.id);
    expect(get).not.toHaveBeenCalledWith(plan.id);
    const input = inputFor(question,undefined,true);
    get.mockClear();
    expect(preview(repos,input).recalled?.[0]?.topicId).toBe(old.id);
    expect(get.mock.calls.filter(([id])=>id!==input.id).length).toBeLessThanOrEqual(12);
    const added = seed(repos,'我在小码头看见的那只白猫叫泡泡。');
    const cat = inputFor('帮我找找上次说的小码头那只白猫。',undefined,true);
    get.mockClear();
    expect(recallCount(repos,input.id)).toBe(n+2);
    expect(recallCount(repos,old.id)).toBe(n+1);
    await warmRecallIndex(repos);
    expect(get.mock.calls).toEqual([[added.id]]);
    expect(preview(repos,cat).recalled?.[0]?.topicId).toBe(added.id);
    const paused = repos.topics.save({...added,paused:true})!;
    expect(preview(repos,cat).recalled).toBeUndefined();
    const hidden = repos.topics.save({...paused,paused:false,archived:true})!;
    expect(recallCount(repos,input.id)).toBe(n+1);
    const active = repos.topics.save({...hidden,archived:false})!;
    expect(preview(repos,cat).recalled?.[0]?.topicId).toBe(added.id);
    get.mockClear();
    update(repos,{recallExcluded:[added.id]});
    expect(preview(repos,cat).recalled).toBeUndefined();
    expect(get).not.toHaveBeenCalledWith(added.id);
    update(repos,{recallExcluded:[]});
    expect(preview(repos,cat).recalled?.[0]?.topicId).toBe(added.id);
    expect(repos.topics.erase(active.id,active.revision,false,()=>false)).toBe(true);
    expect(recallCount(repos,input.id)).toBe(n+1);
    expect(preview(repos,cat).recalled).toBeUndefined();
    expect(scan).toHaveBeenCalledTimes(1);
  }));

  it('例外双向生效，旧预览和包含旧话的衍生答复也不能越过接收方限制',() => withReplay(mockProvider,async repos => {
    const source = seed(repos,original);
    const here = seed(repos,'明天要出门了。');
    const input = inputFor(question,here,true);
    const current = startTurn(repos,input,true);
    const turn = current.turns.at(-1)!;
    const pure = () => recallCandidates([source],localMemory(repos),current,turn,topicContext(current,turn));
    update(repos,{recallAll:true,recipient});
    expect(pure()[0]?.message).toBe(original);
    const before = preview(repos,input);
    expect(before.recalled?.[0]?.message).toBe(original);
    update(repos,{recallExcluded:[source.id]});
    expect(recallableTurnIds(source,localMemory(repos)).size).toBe(0);
    expect(pure()).toEqual([]);
    update(repos,{recallExcluded:[here.id]});
    expect(recallableTurnIds(source,localMemory(repos)).size).toBe(1);
    expect(pure()).toEqual([]);
    expect(recallCount(repos,here.id)).toBe(0);
    const get = vi.spyOn(repos.topics,'get');
    expect(preview(repos,input).recalled).toBeUndefined();
    const requests:string[] = [];
    const skipped = await reply(repos,startTurn(repos,{...input,recallScope:before.recallScope}),recipient.modelId,async req=>{
      requests.push(JSON.stringify(req.messages));
      return {...answer,text:'我不确定。'};
    });
    expect(skipped.turns.at(-1)!.recalled).toBeUndefined();
    expect(requests[0]).not.toContain('海鸥');
    expect(get).not.toHaveBeenCalledWith(source.id);
    const next = startTurn(repos,inputFor(question,undefined,true));
    const sent = await reply(repos,next,recipient.modelId,async ()=>answer);
    expect(sent.turns[0]?.recalled?.[0]?.topicId).toBe(source.id);
    const followup = inputFor('接着说。',sent,true);
    expect(JSON.stringify(preview(repos,followup))).toContain('海鸥');
    update(repos,{recallExcluded:[here.id,sent.id]});
    expect(JSON.stringify(preview(repos,followup))).not.toContain('海鸥');
  }));

  it('扩大范围时重新核对端点，旧接收方失效仍可增加例外和停用',() => withReplay(mockProvider,async repos => {
    expect(()=>update(repos,{recallAll:true})).toThrow(/接收模型/);
    update(repos,{recallAll:true,recipient});
    const old = seed(repos,original);
    const input = inputFor(question,undefined,true);
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
    const baseUrl = 'https://changed.invalid';
    repos.sources.update(recipient.sourceId,{baseUrl});
    expect(preview(repos,input).recalled).toBeUndefined();
    update(repos,{recallExcluded:[old.id]});
    expect(()=>update(repos,{recallExcluded:[]})).toThrow(/接收模型/);
    expect(()=>update(repos,{recallAll:false,recall:[old.id]})).toThrow(/接收模型/);
    update(repos,{recallExcluded:[],recipient:{...recipient,baseUrl}});
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
    repos.sources.update(recipient.sourceId,{baseUrl:recipient.baseUrl});
    expect(update(repos,{recallAll:false}).recipient).toBeUndefined();
  }));

  it('新写入的等待轮不作来源，选取已含旧话的 AI 卡时也要复核双向例外',()=>withReplay(mockProvider,async repos => {
    update(repos,{recallAll:true,recipient});
    const waiting = startTurn(repos,inputFor(original));
    waiting.turns[0]!.waiting = true;
    repos.topics.save(waiting);
    expect(preview(repos,inputFor(question,undefined,true)).recalled).toBeUndefined();
    const old = seed(repos,original);
    const b = await reply(repos,startTurn(repos,inputFor(question,undefined,true)),recipient.modelId,async ()=>answer);
    const quoted = changeTopic(repos,b.id,b.revision,{op:'quote',id:b.turns[0]!.id,speaker:'ai',body:answer.text});
    const input = inputFor('想用这一条。');
    input.sources = [{kind:'topic',id:b.id,item:quoted.ideas[0]!.id,stamp:String(quoted.revision),
      title:quoted.title,excerpt:answer.text,attribution:'AI 建议'}];
    expect(startTurn(repos,input,true).turns[0]!.recallDependencies?.[0]?.topicId).toBe(old.id);
    for (const id of [old.id,b.id,input.id]) {
      update(repos,{recallExcluded:[id]});
      expect(()=>startTurn(repos,input,true)).toThrow(/未获授权/);
    }
  }));

  it.each(['停用','来源例外','当前话题例外'])('请求中%s 取消在途结果，重试不再发送原话',kind=>withReplay(mockProvider,async repos => {
    const old = seed(repos,original);
    update(repos,{recallAll:true,recipient});
    const pending = startTurn(repos,inputFor(question,undefined,true));
    const requests:string[] = [];
    let stopped = false;
    await expect(reply(repos,pending,recipient.modelId,async req=>{
      requests.push(JSON.stringify(req.messages));
      update(repos,kind === '停用' ? {recallAll:false} : {recallExcluded:[kind === '来源例外' ? old.id : pending.id]});
      stopped = !!req.signal?.aborted;
      return answer;
    })).rejects.toThrow(/授权已变化/);
    expect(stopped).toBe(true);
    expect(requests[0]).toContain(original);
    expect(repos.topics.get(pending.id)).toEqual(pending);
    await reply(repos,pending,recipient.modelId,async req=>{
      requests.push(JSON.stringify(req.messages));
      return {...answer,text:'暂时不确定。'};
    });
    expect(requests[1]).not.toContain('海鸥');
  }));

  it('目录保留归档中的例外，计数扣除当前对话，删除不丢失全部模式和绑定',()=>withReplay(mockProvider,async repos => {
    const a = seed(repos,original);
    const b = seed(repos,'刚刚翻完一本旧杂志。');
    const archived = repos.topics.save({...a,archived:true})!;
    const initial = update(repos,{recallAll:true,recipient,recallExcluded:[a.id]});
    const router = new Router();
    registerTopicRoutes(router,{repos} as AppContext);
    const directory = router.match('POST','/v1/topic-directory')!;
    const page = await directory.handler({body:{scope:'recall'}} as RouteRequest) as TopicDirectory;
    expect(page.items.map(t=>t.id)).toContain(a.id);
    const count = router.match('GET','/v1/topic-memory/count/' + b.id)!;
    expect(await count.handler({params:count.params} as RouteRequest)).toBe(0);
    const path = '/v1/topics/' + a.id + '?revision=' + archived.revision + '&purge=no';
    const url = new URL(path,'http://localhost');
    const remove = router.match('DELETE',url.pathname)!;
    await remove.handler({params:remove.params,url} as RouteRequest);
    expect(localMemory(repos)).toMatchObject({recallAll:true,recallExcluded:[],recipient});
    expect(recallCount(repos,randomUUID())).toBe(1);
    expect(()=>saveLocalMemory(repos,initial)).toThrow(/授权已经变化/);
    expect(repos.topics.save({...a,revision:0})).toBeUndefined();
  }));
});
