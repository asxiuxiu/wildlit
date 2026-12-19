import { describe, expect, it } from 'vitest';
import { CHAT_PERSONAS, type TopicPreview } from '@inkframe/shared';
import { rapport, rapportDirection } from '../src/services/rapport';
import { chatText, conversationState } from '../src/services/conversation';
import { runTopic, startTurn } from '../src/services/topics';
import { inputFor, mockProvider, seed, withReplay } from './conversationReplay';

const mochi = CHAT_PERSONAS.find(p=>p.id==='mochi')!;
const cat = CHAT_PERSONAS.find(p=>p.id==='cat')!;
function context(message:string,...exchanges:[string,string][]):TopicPreview {
  return {message,branch:'',board:[],materials:[],
    history:exchanges.map(([message,answer],i)=>({id:String(i),message,answer,correction:false}))};
}

describe('随聊中从可见原话重建角色和朋友的相处状态',()=>{
  it('表态、改口和会意的标记只能有一个，普通正文兼容不带标记的模型',()=>{
    for (const mark of ['【表态】','【改口】','【会意】']) {
      expect(chatText(mark+' 我猜错了。')).toBe('我猜错了。');
      expect(chatText(mark)).toBeUndefined();
      expect(chatText('【接话】嗯。'+mark+'哦。')).toBeUndefined();
    }
    expect(chatText('我猜错了。')).toBe('我猜错了。');
  });
  it('分清角色立场、对方的计划和两人一起说过的事。换角色后不冒领看法',()=>{
    const c = context('哈哈哈今天他自己也猜反了。',
      ['下次我给他看看。','我等你消息。'],['咱俩全猜反了。','我猜他一眼就能看出来。']);
    expect(rapport(c,mochi)).toMatchObject({
      stance:{kind:'prediction',turnId:'1'},shared:{kind:'together',turnId:'1'},beat:'laugh',
    });
    expect(rapport(c,cat).stance).toBeUndefined();
    expect(rapport(c,cat).shared?.turnId).toBe('1');
    expect(rapport(c,cat).shared?.sameSpeaker).toBe(false);
    c.history.pop();
    expect(rapport(c,mochi)).toMatchObject({stance:{kind:'interest'},shared:{kind:'plan'}});
    c.history[0]!.answer=undefined;
    c.history[0]!.waiting=true;
    expect(rapport(c,mochi)).toEqual({avoid:{},beat:'laugh'});
  });

  it('转述别人的要求不改变相处方式，普通问来源和指出助手编错有区别',()=>{
    const c = context('哪来的雪？',['她说“别再追问我”。','那就等等。']);
    expect(rapport(c,mochi).beat).toBe('ordinary');
    expect(conversationState(c).noChoices).toBe(false);
    c.history[0]!.answer='外面有雪。';
    expect(rapport(c,mochi).beat).toBe('repair');
    expect(rapport(context('你觉得呢？',['我喜欢别人问我。','好。']),mochi).avoid.questions).toBe(false);
  });

  it('换题和更正截断旧的猜测，先前明确的相处偏好继续生效',()=>{
    const c = context('哎对了，刚才出门下雪了。',['我不喜欢被分析。','好。'],['我准备跟他打个赌。','我赌你赢。']);
    expect(rapport(c,mochi)).toEqual({avoid:{analysis:true},beat:'switch'});
    c.history.push({id:'2',message:c.message,answer:'嗯。',correction:false});
    c.message='现在雪停了。';
    expect(rapport(c,mochi).stance).toBeUndefined();
    c.history[2]!.message='改口了，我们不比了。';
    c.history[2]!.correction=true;
    expect(rapport(c,mochi).shared).toBeUndefined();
    expect(rapport(c,mochi).stance).toBeUndefined();
  });

  it('一次邀请只影响这次，明确改变习惯才延续。拒绝引用、转述和角色自己说的偏好',()=>{
    const c = context('这次你帮我分析一下。',['我不喜欢被分析。','我讨厌被追问。'],
      ['她说“以后不要追问我”。','好。'],['这次别逗我。','嗯。']);
    expect(rapport(c,cat).avoid).toEqual({analysis:false});
    c.history.push({id:'3',message:c.message,answer:'好的。',correction:false});
    c.message='刚才下雨了。';
    expect(rapport(c,cat).avoid).toEqual({analysis:true});
    c.history.push({id:'4',message:'以后可以帮我分析。',answer:'行。',correction:false});
    expect(rapport(c,cat).avoid).toEqual({analysis:false});
  });

  it('其他话题只用已带来的明确偏好，不从旧话编共同经历。当前明确请求优先',()=>{
    const c=context('又来了。');
    c.recalled=[{topicId:'a',turnId:'b',message:'平时不要拿我开玩笑。咱俩约好了。'}];
    expect(rapport(c,mochi)).toEqual({avoid:{teasing:true},beat:'ordinary'});
    c.message='今天可以逗我。';
    expect(rapport(c,mochi).avoid.teasing).toBe(false);
    delete c.recalled;
    expect(rapportDirection(rapport(context('又来了。'),mochi))).toBe('');
  });

  it('正式生成只标记允许的那轮，原文不进系统指令，标记不落库，排除后不残留',()=>
    withReplay(mockProvider,async repos=>{
      const prior=seed(repos,'明天我去试一试铜铃。','我猜你会挑紫色的。');
      const modelId=mockProvider.modelId;
      const calls:Array<{system:string;content:string}>=[];
      async function run(input:ReturnType<typeof inputFor>) {
        const topic=startTurn(repos,input);
        return runTopic(repos,topic.id,{sourceId:'replay',modelId,task:'reply',turnId:input.turnId,revision:topic.revision},
          undefined,async req=>{
            calls.push({system:req.system,content:JSON.stringify(req.messages)});
            return {text:'【改口】我猜错了。',toolCalls:[],usage:{tokensIn:1,tokensOut:1}};
          });
      }
      const first=await run(inputFor('买了个红的。',prior));
      expect(calls[0]!.system).not.toMatch(/铜铃|紫色/);
      expect(calls[0]!.content).toContain('【你当时的看法，非事实】我猜你会挑紫色的。');
      expect(calls[0]!.content).toContain('【朋友当时的打算】明天我去试一试铜铃。');
      expect(JSON.stringify(first)).not.toMatch(/当时的看法|当时的打算|【改口】/);
      await run({...inputFor('明白了。',first),exclude:[prior.turns[0]!.id]});
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(calls[1])).not.toMatch(/铜铃|紫色|朋友当时的打算/);
    }));
});
