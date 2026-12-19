import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { scrubTopic } from '@inkframe/core';
import { type TopicMemory, type Topic } from '@inkframe/shared';
import { localMemory, previewConversation, saveLocalMemory, warmRecallIndex } from '../src/services/topicRecall';
import { changeTopic, runTopic, startTurn } from '../src/services/topics';
import { authorize, inputFor, mockProvider, preview, reply, seed, withReplay } from './conversationReplay';

const original = '天文馆北门那只旧钟的名字是海鸥。';
const question = '能找找我上次说过的天文馆北门的旧钟叫什么吗？';
const provider = {sourceId:'replay',modelId:mockProvider.modelId};
const recipient = { ...provider,protocol:mockProvider.protocol,baseUrl:mockProvider.baseUrl };
const settings = (topic:Topic):TopicMemory => ({
  recall:[topic.id], recipient, enabled:false,home:false,allowed:[],hidden:[],
});
const answer = (text:string) => ({text,toolCalls:[],usage:{tokensIn:1,tokensOut:1}});

describe('外发许可、原话版本与衍生回复',()=>{
  it('旧版清理来源后，不把无版本的后续转述重新当成独立回复发送或整理',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    const first = seed(repos,question,'最初叫海鸥。');
    first.turns[0]!.recalled = [{topicId:old.id,turnId:old.turns[0]!.id}];
    const legacy = seed(repos,'那就是它。','我记得那只海鸥。',repos.topics.save(first)!);
    expect(JSON.stringify(preview(repos,inputFor('接着讲。',legacy)))).not.toContain('海鸥');
    expect(scrubTopic(legacy,old.id)).toBe(true);
    const last = legacy.turns.at(-1)!;
    Object.assign(last,{model:provider.modelId,organize:true,done:false});
    const cleaned = repos.topics.save(legacy)!;
    expect(last.answer).toContain('海鸥');
    expect(JSON.stringify(preview(repos,inputFor('接着讲。',cleaned)))).not.toContain('海鸥');
    const sent:string[] = [];
    await runTopic(repos,cleaned.id,{...provider,task:'organize',turnId:last.id,revision:cleaned.revision},
      undefined,async req=>{
        sent.push(JSON.stringify(req.messages));
        return answer('{"ideas":[],"ties":[]}');
      });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain('海鸥');
  }));

  it('手选 AI 卡跨越两个话题也要复核上游授权，排除原话立即阻止旧选区和重试',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    authorize(repos,[old.id]);
    const b = await reply(repos,startTurn(repos,inputFor(question,undefined,true)),provider.modelId,async ()=>answer('海鸥。'));
    const quoted = changeTopic(repos,b.id,b.revision,{op:'quote',id:b.turns[0]!.id,speaker:'ai',body:'海鸥。'});
    const input = inputFor('想用这一条。');
    input.sources = [{kind:'topic',id:b.id,item:quoted.ideas[0]!.id,stamp:String(quoted.revision),
      title:quoted.title,excerpt:'海鸥。',attribution:'AI 建议'}];
    const pending = startTurn(repos,input);
    expect(pending.turns[0]!.recallDependencies).toEqual(b.turns[0]!.recallDependencies);
    const generate = vi.fn(async ()=>answer('不能送出。'));
    repos.sources.insert({ id:'another',name:'other',protocol:mockProvider.protocol,baseUrl:mockProvider.baseUrl,
      models:[{id:provider.modelId,displayName:'other',contextWindow:null}] });
    await expect(runTopic(repos,pending.id,{...provider,sourceId:'another',task:'reply',turnId:input.turnId,revision:pending.revision},
      undefined,generate)).rejects.toThrow(/未获授权/);
    changeTopic(repos,old.id,old.revision,{op:'exclude',id:old.turns[0]!.id,value:true});
    expect(()=>startTurn(repos,{...input,id:randomUUID()})).toThrow(/未获授权/);
    await expect(reply(repos,pending,provider.modelId,generate)).rejects.toThrow(/未获授权/);
    expect(generate).not.toHaveBeenCalled();
  }));

  it('旧白名单保留选项，必须确认当前模型和端点。过期页面无法覆盖新撤权',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    repos.settings.putMany({topicMemory:JSON.stringify({...settings(old),recipient:undefined})});
    const input = inputFor(question,undefined,true);
    expect(localMemory(repos).recall).toEqual([old.id]);
    expect(preview(repos,input).recalled).toBeUndefined();
    expect(()=>saveLocalMemory(repos,{...settings(old),recipient:{...recipient,baseUrl:'https://elsewhere.invalid'}})).toThrow(/端点/);
    const saved = saveLocalMemory(repos,settings(old));
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
    const topic = startTurn(repos,input,true);
    expect(previewConversation(repos,topic,topic.turns[0]!,true,{...provider,modelId:'unknown'}).recalled).toBeUndefined();
    saveLocalMemory(repos,{...saved,recall:[]});
    expect(()=>saveLocalMemory(repos,saved)).toThrow(/授权已经变化/);
    expect(localMemory(repos).recall).toEqual([]);
  }));

  it('预览之后新增更匹配的旧话不可替换已看过的材料，即使 ID 和 revision 没变',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    authorize(repos,[old.id]);
    const input = inputFor(question,undefined,true);
    const view = preview(repos,input);
    expect(view.recalled?.[0]?.message).toBe(original);
    old.turns[0]!.message = '天文馆北门那只旧钟的名字是大风车。';
    repos.db.prepare('UPDATE topic SET content=? WHERE id=?').run(JSON.stringify(old),old.id);
    expect(preview(repos,input).recalled?.[0]?.message).toContain('大风车');
    const pending = startTurn(repos,{ ...input,recallScope:view.recallScope });
    let sent = '';
    const done = await reply(repos,pending,provider.modelId,async request=>{
      sent = JSON.stringify(request.messages);
      return answer('不确定。');
    });
    expect(sent).toContain(question);
    expect(sent).not.toMatch(/海鸥|大风车/);
    expect(done.turns[0]?.recalled).toBeUndefined();
  }));

  it.each(['撤回又恢复','换端点又换回','同版本替换原话','排除原话'])('%s 仍不接收迟到结果',kind=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    const saved = saveLocalMemory(repos,settings(old));
    const pending = startTurn(repos,inputFor(question,undefined,true));
    let aborted = false;
    const calls:string[] = [];
    await expect(reply(repos,pending,provider.modelId,async request=>{
      calls.push(JSON.stringify(request.messages));
      if (kind === '撤回又恢复') {
        const disabled = saveLocalMemory(repos,{...saved,recall:[]});
        saveLocalMemory(repos,{...saved,revision:disabled.revision});
      } else if (kind === '换端点又换回') {
        repos.sources.update('replay',{baseUrl:mockProvider.baseUrl+'/v2'});
        repos.sources.update('replay',{baseUrl:mockProvider.baseUrl});
      } else if (kind === '同版本替换原话') {
        repos.db.prepare('UPDATE topic SET content=? WHERE id=?').run(JSON.stringify(old),old.id);
      } else changeTopic(repos,old.id,old.revision,{op:'exclude',id:old.turns[0]!.id,value:true});
      aborted = !!request.signal?.aborted;
      return answer('迟到答案。');
    })).rejects.toThrow(/变化/);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(original);
    if (kind === '撤回又恢复' || kind === '排除原话') expect(aborted).toBe(true);
    expect(repos.topics.get(pending.id)).toEqual(pending);
  }));

  it('临时补发「这句别记」中止转述复核，同一轮重试和新预览都排除该句，保留其余授权',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    authorize(repos,[old.id]);
    const first = await reply(repos,startTurn(repos,inputFor(question,undefined,true)),provider.modelId,async ()=>answer('海鸥。'));
    const input = inputFor('我的朋友又来天文馆北门了。',first,true);
    const next = startTurn(repos,input);
    const sent:string[] = [];
    let stopped = false;
    await expect(reply(repos,next,provider.modelId,async req=>{
      sent.push(JSON.stringify(req.messages));
      if (sent.length === 2) {
        startTurn(repos,{...inputFor('这句别记。',old),chat:false});
        stopped = !!req.signal?.aborted;
      }
      return answer(sent.length === 1 ? '钟还在吗？' : 'KEEP');
    })).rejects.toThrow(/变化/);
    expect(sent).toHaveLength(2);
    expect(sent.every(m=>m.includes('海鸥'))).toBe(true);
    expect(stopped).toBe(true);
    expect(repos.topics.get(next.id)).toEqual(next);
    expect(localMemory(repos).recall).toEqual([old.id]);
    expect(preview(repos,inputFor(question,undefined,true)).recalled).toBeUndefined();
    const retry:string[] = [];
    const done = await reply(repos,next,provider.modelId,async req=>{
      retry.push(JSON.stringify(req.messages));
      return answer(retry.length === 1 ? '钟还在吗？' : 'KEEP');
    });
    expect(retry).toHaveLength(2);
    expect(retry.join('')).not.toContain('海鸥');
    expect(done.turns.at(-1)?.recallDependencies).toBeUndefined();
  }));

  it('接收方改了同主机下的路径，自动回想与后续整理都不能沿用旧端点',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    authorize(repos,[old.id]);
    const first = startTurn(repos,{...inputFor(question,undefined,true),organize:true});
    const done = await reply(repos,first,provider.modelId,async ()=>answer('名称是海鸥。'));
    repos.sources.update('replay',{baseUrl:mockProvider.baseUrl+'/new'});
    const generate = vi.fn(async ()=>answer('空'));
    await expect(runTopic(repos,done.id,{...provider,task:'organize',revision:done.revision,turnId:done.turns[0]!.id},
      undefined,generate)).rejects.toThrow(/切回/);
    expect(generate).not.toHaveBeenCalled();
    const view = preview(repos,inputFor(question,done,true));
    expect(JSON.stringify(view)).not.toContain('海鸥');
    expect(view.recalled).toBeUndefined();
  }));

  it('沿两层转述和整理卡传播依赖。拒绝关联只影响当前话题，撤销后仍可查到原话',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    const initial = saveLocalMemory(repos,settings(old));
    const first = await reply(repos,startTurn(repos,inputFor(question,undefined,true)),provider.modelId,async ()=>answer('海鸥。'));
    const next = startTurn(repos,inputFor('刚才那两个字让我想到了大海。',first,true));
    const sent:string[] = [];
    const second = await reply(repos,next,provider.modelId,async req=>{
      sent.push(JSON.stringify(req.messages));
      return answer('蓝羽毛的标志。');
    });
    expect(sent[0]).toContain('海鸥');
    const turn = second.turns.at(-1)!;
    expect(turn.recalled).toBeUndefined();
    expect(turn.recallDependencies).toEqual(first.turns[0]!.recallDependencies);
    const kept = changeTopic(repos,second.id,second.revision,{op:'quote',id:turn.id,speaker:'ai',body:turn.answer!});
    const input = inputFor('沿着刚才那个意思继续聊聊。',kept,true);
    expect(JSON.stringify(preview(repos,input))).toContain('蓝羽毛');
    const dismissed = saveLocalMemory(repos,{...initial,dismissed:[{inTopic:first.id,...first.turns[0]!.recalled![0]!}]});
    expect(JSON.stringify(preview(repos,input))).not.toMatch(/蓝羽毛|海鸥/);
    expect(preview(repos,inputFor(question,undefined,true)).recalled?.[0]?.message).toBe(original);
    saveLocalMemory(repos,{...dismissed,dismissed:[]});
    expect(JSON.stringify(preview(repos,input))).toContain('蓝羽毛');
    authorize(repos,[]);
    const pending = startTurn(repos,input);
    await reply(repos,pending,provider.modelId,async req=>{
      sent.push(JSON.stringify(req.messages));
      return answer('可以。');
    });
    expect(sent.at(-1)).not.toMatch(/蓝羽毛|海鸥/);
    expect(scrubTopic(kept,old.id)).toBe(true);
    expect(JSON.stringify(kept)).not.toMatch(/蓝羽毛|海鸥/);
    expect(kept.turns[1]!.message).toContain('大海');
  }));

  it('索引分批回填时撤权，拒绝超大来源，修复后可继续检索。事务回滚不会污染索引',()=>withReplay(mockProvider,async repos=>{
    const old = seed(repos,original);
    const huge = seed(repos,'巨大的不可见内容。');
    const input = inputFor(question,undefined,true);
    const saved = saveLocalMemory(repos,{...settings(old),recall:[old.id,huge.id,...Array.from({length:80},()=>randomUUID())]});
    expect(preview(repos,input).indexing).toBeTruthy();
    saveLocalMemory(repos,{...saved,recall:[]});
    expect(await warmRecallIndex(repos)).toEqual({ready:0,total:0});
    expect(preview(repos,input).recalled).toBeUndefined();
    authorize(repos,[old.id,huge.id]);
    const update = repos.db.prepare('UPDATE topic SET content=? WHERE id=?');
    update.run(JSON.stringify({...huge,filler:'x'.repeat(2*1024*1024)}),huge.id);
    expect(preview(repos,input).recallUnavailable).toBe(true);
    update.run(JSON.stringify(huge),huge.id);
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
    expect(()=>repos.db.transaction(()=>{
      update.run(JSON.stringify({...old,archived:true}),old.id);
      throw new Error('回滚');
    })()).toThrow('回滚');
    expect(preview(repos,input).recalled?.[0]?.message).toBe(original);
  }));
});
