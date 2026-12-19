import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../src/providers/chat';
import { groundingCheck, needsGroundingCheck } from '../src/services/conversation';
import { startTurn } from '../src/services/topics';
import { inputFor, mockProvider, preview, reply, seed, withReplay } from './conversationReplay';

const answer = (text:string) => ({ text, toolCalls:[], usage:{ tokensIn:1, tokensOut:1 } });

describe('随聊仅复核现实关系中的事实', () => {
  it('从当前草稿发现未经确认的推断，不把引用、普通反应或虚构情节算进去',()=>
    withReplay(mockProvider,async repos=>{
      const context=preview(repos,inputFor('门口的人又问了一遍。'));
      expect(needsGroundingCheck(context,'人家问了两遍，说明刚才还去过另一家。')).toBe(true);
      expect(needsGroundingCheck(context,'他早就知道了吧？')).toBe(true);
      expect(needsGroundingCheck(context,'屋里那位全听见了。')).toBe(true);
      expect(needsGroundingCheck(context,'你说的“他肯定来过”是猜的吗？')).toBe(false);
      expect(needsGroundingCheck(context,'说明书还在吗？')).toBe(false);
      expect(needsGroundingCheck(context,'哈哈哈那我就放心了。')).toBe(false);
      expect(needsGroundingCheck({...context,message:'小说里的主角到了。'},'他肯定来过。')).toBe(false);
    }));

  it('看本人可见的近况，不因疑问句跳过，也不拿助手的猜测、被排除的旧话或虚构材料触发复核', () =>
    withReplay(mockProvider,async repos => {
      const history = seed(repos,'同事把我那套工具送回来了。','是不是准备搬家了？');
      const next = inputFor('他要走了吗？',history);
      expect(needsGroundingCheck(preview(repos,next))).toBe(true);
      expect(needsGroundingCheck(preview(repos,{...next,exclude:[history.turns[0]!.id]}))).toBe(false);
      expect(needsGroundingCheck(preview(repos,inputFor('帮我翻译这句。',history)))).toBe(false);
      expect(needsGroundingCheck(preview(repos,inputFor('小说里，我爸提前退休了。')))).toBe(false);
      const guess = seed(repos,'刚才听见有人敲门。','是你说的“我的朋友”吗？');
      expect(needsGroundingCheck(preview(repos,inputFor('还没开门。',guess)))).toBe(false);
    }));

  // 模拟的是复核结果，核对送审范围、原话保真和替换路径。语义判断仍需真实模型与人工对照。
  it.each([
    ['打趣', '哈哈哈这下门铃可失业了', 'KEEP'],
    ['真疑问', '她到了吗？', 'KEEP。'],
    ['假设', '要是我也住隔壁，我也去敲两下。', 'KEEP'],
    ['问题里带了未经证实的前提', '咦，她怎么又迟到了？', '咦，她到了吗？'],
    ['推断动机', '笑死。她肯定是故意躲你。', '笑死。'],
    ['虚构人物和动作', '嚯，她还叫上弟弟一块来的。', '嚯。'],
  ])('%s只送审一次，保留通过的字句，不把废稿带进历史', (_kind,draft,verdict) =>
    withReplay(mockProvider,async repos => {
      const topic = startTurn(repos,inputFor('我的朋友说她要过来敲门。'));
      const calls: Array<{system:string; messages:ChatMessage[]}> = [];
      const result = await reply(repos,topic,mockProvider.modelId,async ({system,messages}) => {
        calls.push({system,messages});
        return answer(calls.length === 1 ? '【接话】' + draft : verdict);
      },'standard');
      expect(calls).toHaveLength(2);
      expect(calls[1]!.system).toContain(groundingCheck);
      expect(calls[1]!.messages).toEqual([{role:'user',content:JSON.stringify({messages:calls[0]!.messages,candidate:draft})}]);
      const accepted = verdict.startsWith('KEEP') ? draft : verdict;
      expect(result.turns[0]!.answer).toBe(accepted);
      const history = preview(repos,inputFor('后来呢？',result)).history;
      expect(history.map(t => t.answer)).toEqual([accepted]);
      if (accepted !== draft) expect(JSON.stringify(repos.topics.get(topic.id))).not.toContain(draft);
    }));

  it.each(['KEEP\n复核说明不应进入对话。','【回答】KEEP：不应显示内部说明。','keep，没问题。'])('复核夹带说明时不展示指令或草稿，保留同一轮供重试（%#）', verdict =>
    withReplay(mockProvider,async repos => {
      const topic = startTurn(repos,inputFor('我的同事今天又来了。'));
      let calls = 0;
      await expect(reply(repos,topic,mockProvider.modelId,async () =>
        answer(++calls === 1 ? '这么快？' : verdict),'standard')).rejects.toThrow('原话已保留');
      expect(calls).toBe(2);
      expect(repos.topics.get(topic.id)).toEqual(topic);
    }));
});
