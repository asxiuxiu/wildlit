import { describe, expect, it } from 'vitest';
import type { Repos } from '@inkframe/db';
import { RecallHistorySchema, RecallHistoryQuerySchema } from '@inkframe/shared';
import type { AppContext } from '../src/context';
import { Router, type RouteRequest } from '../src/router';
import { registerTopicRoutes } from '../src/routes/topics';
import { recallHistory } from '../src/services/recallHistory';
import { localMemory, saveLocalMemory } from '../src/services/topicRecall';
import { changeTopic, startTurn } from '../src/services/topics';
import { authorize, inputFor, mockProvider, reply, seed, withReplay } from './conversationReplay';

const original = '天文馆北门那只旧钟的名字是海鸥。';
async function sent(repos:Repos) {
  const source = startTurn(repos,{...inputFor(original),chat:false});
  authorize(repos,[source.id]);
  const input = inputFor('能找找我上次说过的天文馆北门的旧钟叫什么吗？',undefined,true);
  const receiver = await reply(repos,startTurn(repos,input),mockProvider.modelId,async () => ({
    text:'海鸥。', toolCalls:[], usage:{tokensIn:1,tokensOut:1},
  }));
  const ref = {topicId:source.id,turnId:source.turns[0]!.id};
  const query = {topicId:receiver.id,turnId:input.turnId};
  expect(receiver.turns[0]!.recalled).toEqual([ref]);
  return { source,receiver,ref,query,read:() => recallHistory(repos,query) };
}

describe('本机核对旧回复实际引用的原话',() => {
  it('撤回发送授权后仍能回看原话，接口只收接收轮次，不接受另指定的来源或版本',() => withReplay(mockProvider,async repos => {
    const {source,query,ref,read} = await sent(repos);
    const expected = [{...ref,status:'available',at:source.turns[0]!.at,message:original}];
    expect(read()).toEqual(expected);
    saveLocalMemory(repos,{...localMemory(repos),recall:[]});
    const router = new Router();
    registerTopicRoutes(router,{repos} as AppContext);
    const route = router.match('POST','/v1/topic-recall-history')!;
    expect(route.readOnly).toBe(true);
    const result = await route.handler({body:query} as RouteRequest);
    expect(RecallHistorySchema.parse(result)).toEqual(expected);
    expect(RecallHistoryQuerySchema.safeParse({...query,ref,stamp:'a'.repeat(64)}).success).toBe(false);
    expect(recallHistory(repos,ref)).toEqual([]);
  }));

  it.each(['换原文','换时间','清理','排除','归档','隐藏卡片','不再记录','损坏的设置'])('%s 后不展开，不泄露现版标题或原话',kind => withReplay(mockProvider,async repos => {
    const {source,ref,read} = await sent(repos);
    const turn = source.turns[0]!;
    if (kind === '隐藏卡片') {
      const edited = changeTopic(repos,source.id,source.revision,{ op:'quote',id:turn.id,speaker:'author',body:original });
      saveLocalMemory(repos,{...localMemory(repos),hidden:[edited.ideas[0]!.id]});
    } else if (kind === '不再记录') seed(repos,'这句别记。',undefined,source);
    else if (kind === '损坏的设置') repos.settings.putMany({topicMemory:'{'});
    else {
      if (kind === '换原文') turn.message = '天文馆北门那只旧钟的名字是鲸鱼。';
      if (kind === '换时间') turn.at = '2020-07-01T12:00:00.000Z';
      if (kind === '清理') turn.cleared = true;
      if (kind === '排除') turn.excluded = true;
      if (kind === '归档') source.archived = true;
      // 模拟同步覆盖，ID 和话题修订号都没有变。
      repos.db.prepare('UPDATE topic SET content=? WHERE id=?').run(JSON.stringify(source),source.id);
    }
    expect(read()).toEqual([{...ref,status:'unavailable'}]);
  }));

  it('旧版仅有指针时明确未知，不能拿衍生依赖或当前文本冒充发送记录',() => withReplay(mockProvider,async repos => {
    const {receiver,ref,read} = await sent(repos);
    const turn = receiver.turns[0]!;
    const [first] = turn.recallDependencies!;
    delete turn.recallDependencies;
    const legacy = repos.topics.save(receiver)!;
    expect(read()).toEqual([{...ref,status:'unknown'}]);
    legacy.turns[0]!.recallDependencies = [{...first!,turnId:turn.id}];
    const changed = repos.topics.save(legacy)!;
    expect(read()).toEqual([{...ref,status:'unknown'}]);
    changed.turns[0]!.cleared = true;
    repos.topics.save(changed);
    expect(read()).toEqual([]);
  }));
});
