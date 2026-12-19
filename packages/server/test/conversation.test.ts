import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isCorrection, isPause } from '@inkframe/core';
import { TurnSchema, type TopicPreview } from '@inkframe/shared';
import { conversationState, revisionReason } from '../src/services/conversation';
import { asksForProse } from '../src/services/authorship';

const preview = (message:string, ...earlier:string[]):TopicPreview => ({
  message, branch:'', board:[], materials:[],
  history:earlier.map(text => ({id:randomUUID(),message:text,answer:'这里有个细节。',correction:false})),
});
const turn = TurnSchema.parse({ id:randomUUID(),at:new Date().toISOString(),message:'聊聊',mode:'follow',branch:'',
  organize:false,only:false,exclude:[],sources:[],chat:true,done:false,correction:false,excluded:false });

describe('从可见的对话推导聊天方式', () => {
  it('邀请聊天、叙述见闻和明确叫停有不同含义', () => {
    expect(isPause('只听见院子里的风。')).toBe(false);
    expect(isPause('陪我聊聊最近的天气。')).toBe(false);
    expect(isPause('只听我说。')).toBe(true);
    expect(isPause('先别问了。')).toBe(true);
    expect(isCorrection('其实我也很喜欢散步。')).toBe(false);
    expect(isCorrection('是不是白天有光，夜晚是黑的？')).toBe(false);
    expect(isCorrection('不是周三，而是周五。')).toBe(true);
    expect(isCorrection('我记错了。')).toBe(true);
  });
  it('允许简单的应声，尊重先前对交流方式的拒绝和后来主动邀请', () => {
    const declined = '别一直让我选。';
    const state = conversationState(preview('嗯。',declined,'再聊下去吧。'));
    expect(state).toMatchObject({noChoices:true});
    for (const text of ['我想想。','你接着说。','哈哈哈','唉。']) {
      expect(conversationState(preview(text,'你来听听。'))).not.toHaveProperty('stuck');
    }
    expect(conversationState(preview('可以问我一个问题。',declined)).noChoices).toBe(false);
    expect(conversationState(preview('嗯。')).noChoices).toBe(false);
    expect(conversationState(preview('我想不出来。')).noMemory).toBe(false);
    expect(conversationState(preview('再想想','不要提以前的事。')).noMemory).toBe(true);
  });
  it('只看本人对回想的指示，本轮暂停不延续，持续拒绝只在本人主动查找后解除', () => {
    const stop = '以后不要再提以前的事。';
    const request = '你能从我以前说过的话里找到名字吗？';
    for (const message of ['算了，名字我不想翻了。','这轮先别提旧事。','不找了。','今天就到这里。']) {
      expect(conversationState(preview(message)).noMemory,message).toBe(true);
      expect(conversationState(preview('继续聊。',message)).noMemory,message).toBe(false);
      expect(conversationState(preview('继续聊。',stop,message)).noMemory,message).toBe(true);
    }
    for (const message of ['我以前说过一句类似的话。','我还记得以前的事。','我上次在这里找过钥匙。','他问“'+request+'”']) {
      expect(conversationState(preview(message,stop)).noMemory,message).toBe(true);
    }
    expect(conversationState(preview('她说“'+stop+'”，你听出什么了？')).noMemory).toBe(false);
    expect(conversationState(preview(request,stop)).noMemory).toBe(false);
    expect(conversationState(preview('接着聊。',stop,request)).noMemory).toBe(false);
  });
  it('有限任务与寒暄不需要用旧事给答案填尾巴', () => {
    for (const q of ['请帮我换算英尺。','给我翻译这一句。','23 + 18 等于多少？','只要结果']) {
      expect(conversationState(preview(q)).bounded,q).toBe(true);
    }
    expect(conversationState(preview('算了，我还是有点好奇。')).bounded).toBe(false);
  });
  it('对自称有经历与复述对方的原话作区分', () => {
    const view = preview('你也遇到过吗？');
    expect(revisionReason(view,turn,'有啊，我小时候见过。')).toBeTruthy();
    expect(revisionReason(view,turn,'你说“我小时候见过”。')).toBeUndefined();
    expect(revisionReason(view,turn,'我没有亲身经历。')).toBeUndefined();
    expect(revisionReason(preview('不知道。','别一直让我选。'),turn,'那你想要哪一种？')).toBeTruthy();
    expect(revisionReason(preview('我想到草原。'),turn,'你是怀念它，还是想回去？')).toBeTruthy();
  });
  it('方向补语与求代笔区分，小说成稿仍有明确边界', () => {
    for (const message of ['捡回来一张唱片。','传来一段奇怪的声音。','寄来几句祝福。']) {
      expect(asksForProse(message),message).toBe(false);
    }
    for (const message of ['再来一段。','帮我来一段成稿。','接着写第一章。']) {
      expect(asksForProse(message),message).toBe(true);
    }
  });
  it('区分把正文交给助手代写、讨论和作者自己动笔', () => {
    for (const message of ['你帮我把下一章正文写出来。','能不能帮我将第三章的正文完整写出来？']) {
      expect(asksForProse(message),message).toBe(true);
    }
    for (const message of ['不用帮我把下一章正文写出来。','我打算把正文写出来。','你觉得我怎样才能把下一章正文写出来？',
      '帮我把下一章正文拆成几个镜头。','帮我把下一章正文的提纲列出来。','帮我把邮件正文写出来。','帮我把这篇文章正文写出来。']) {
      expect(asksForProse(message),message).toBe(false);
    }
  });
});
