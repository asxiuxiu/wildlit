import { expect, it } from 'vitest';
import { CHAT_PERSONAS, type Topic } from '@inkframe/shared';
import { devKeyForPreset, readAllPresets, readDevKeys } from '../src/presets';
import { completeChat } from '../src/providers/chat';
import { runTopic, startTurn } from '../src/services/topics';
import { chatText } from '../src/services/conversation';
import { saveLocalMemory } from '../src/services/topicRecall';
import { authorize, inputFor, preview, seed, withReplay } from './conversationReplay';
import { liveChats } from './conversationCases';

// 只读取指定模型的开发配置。独立测试库中的对话全部为合成题，真人偏好不作测试输入。
const quick = import.meta.env.MODE === 'conversation-quick';
const flow = import.meta.env.MODE === 'conversation-flow';
const live = import.meta.env.MODE === 'conversation-live';
const title = live ? '从第一句开始连续试聊，不预填角色回答' :
  flow ? '从固定前情连续试聊，逐轮带上真实回复' : '同一见闻的角色首答、交接话轮和自动回想';
it.skipIf(!quick && !flow && !live && import.meta.env.MODE !== 'conversation-turns')(title,async () => {
  const { INKFRAME_CONFIG_DIR:dir, INKFRAME_REAL_PRESET:key, INKFRAME_REAL_MODEL:modelId } = process.env;
  if (!dir?.trim() || !key || !modelId) throw new Error('请指定开发配置目录、预设和模型。');
  const preset = readAllPresets(dir).find(p=>p.key === key && p.models.some(m=>m.id === modelId));
  if (!preset) throw new Error('指定的预设或模型不存在，未改用其他来源。');
  const apiKey = devKeyForPreset(readDevKeys(dir),preset);
  if (!apiKey) throw new Error('指定的预设未配置。');
  const limit = quick ? 4 : live ? 10 : flow ? 12 : 16;
  const seconds = quick ? 60 : live ? 180 : flow ? 120 : 240;
  const signal = AbortSignal.timeout(seconds*1000);
  let calls = 0;
  const opening = '新搬来的楼上住户，走路总绕开一块地板。';
  const target = {sourceId:'replay',modelId};
  console.log('合成对话，含复核最多 ' + limit + ' 次请求，限时 ' + seconds + ' 秒。');
  try {
    await withReplay({...preset,modelId,apiKey},async repos => {
      async function ask(label:string,input:ReturnType<typeof inputFor>,id = 'mochi',previous?:Topic) {
        const topic = startTurn(repos,input);
        let first = true;
        let carried = true;
        let initial:string|undefined;
        const result = await runTopic(repos,topic.id,{...target,task:'reply',turnId:input.turnId,
          revision:topic.revision,persona:{id}},signal,async request => {
          if (signal.aborted || calls >= limit) throw new Error('已到回放上限。');
          if (first && previous) {
            const sent = request.messages.map(m=>m.content).join('\n');
            carried = previous.turns.every(t=>sent.includes(t.message) && (!t.answer || sent.includes(t.answer)));
          }
          calls++;
          const response = await completeChat({...request,signal,followRedirects:false});
          if (live && first) initial = chatText(response.text.trim());
          if (live && !first) console.log('复核或改答前',initial,'\n检查返回',response.text.trim() || '（空）');
          first = false;
          return response;
        },undefined,undefined,'standard');
        expect(carried).toBe(true);
        const turn = result.turns.at(-1)!;
        console.log(label,turn.answer ?? (turn.waiting ? '（已读，留白）' : '（未完成）'));
        return turn;
      }
      if (live) {
        for (const {id,lines} of liveChats) {
          const name = CHAT_PERSONAS.find(p=>p.id===id)!.name;
          let history:Topic|undefined;
          for (const message of lines) {
            const input = inputFor(message,history);
            const turn = await ask('我　'+message+'\n'+name+'　',input,id,history);
            expect(turn.answer).toBeTruthy();
            expect(turn.answer).not.toMatch(/【(?:接话|回答|改口|表态|会意|等对方说完|你当时|朋友当时)/);
            history = repos.topics.get(input.id)!;
          }
        }
        return;
      }
      if (flow) {
        // 固定上次试聊中出问题的位置。每组从这里开始，后续只沿用本次实际回复。
        const dog = ['我今天在小区群里认领了一只走丢的狗。','怎么确定是它，狗自己认的？'] as const;
        const doorway = '它要是能认我就好了。领回家一开门，我家那只正坐玄关看着我。';
        const scenes = [
          { id:'cat', prior:[dog], next:[doorway] },
          { id:'cat', prior:[dog,[doorway,'沙发上那位什么脸色。']], next:[
            '玄关，哪来的沙发。咱俩今天眼神都不太行啊。',
            '我家那只看都没看我，叼了个球给人家。倒显得我是多余的了。',
            '哈哈哈哈刚刚狗主人来接了，进门第一句，哪个是我的？',
          ] },
          { id:'mochi', prior:[['有件怪事，我每天坐的那趟公交车，最近多了个固定乘客，一棵葱。','一棵葱怎么个坐法，占个座？']], next:[
            '没占座。司机师傅拿半个矿泉水瓶种的，搁挡风玻璃那儿。今天我一上车，发现它被剃了个平头。',
            '等下，我问问他。','问了！他说早上吃面掐的。还问我明天要不要也带个鸡蛋来。',
          ] },
          { id:'repair', prior:[['我爸寄来一大箱橘子，每个都用报纸包着。','拿报纸一个个包？'],
            ['嗯，拆到第七个我就舍不得拆了。报纸上有篇我小学时候写的作文。','小学生作文还能上报？']], next:[
            '县里的晚报有个小学生专栏嘛。那篇叫《我的理想》，我写的是长大了去收停车费。',
            '因为当时我以为，收上来的钱全归自己。',
          ] },
        ] as const;
        for (const {id,prior,next} of scenes) {
          const name = CHAT_PERSONAS.find(p=>p.id===id)!.name;
          const [first,...rest] = prior;
          let history = seed(repos,first[0],first[1]);
          for (const [message,answer] of rest) history = seed(repos,message,answer,history);
          for (const t of history.turns) t.personaName = name;
          history = repos.topics.save(history)!;
          for (const message of next) {
            const input = inputFor(message,history);
            const t = await ask('我　' + message + '\n' + name + '　',input,id,history);
            expect(t.answer || (message === '等下，我问问他。' && t.waiting)).toBeTruthy();
            history = repos.topics.get(input.id)!;
          }
        }
        return;
      }
      if (quick) {
        // 同一条旧话、同一句新消息，三个独立新话题。与完整回放共用正式选择、发送和检查路径。
        const old = seed(repos,'周末想去旧货市场摆摊。那台旧收音机我一直没舍得标价。');
        authorize(repos,[old.id]);
        const message = '收摊了。那台旧收音机我又拎回来了。';
        console.log('旧话',old.turns[0]!.message,'\n这次',message);
        for (const p of CHAT_PERSONAS.filter(p=>['mochi','cat','repair'].includes(p.id))) {
          const input = inputFor(message,undefined,true);
          const view = preview(repos,input);
          expect(view.recalled?.map(t=>t.topicId)).toEqual([old.id]);
          const t = await ask(p.name,{...input,recallScope:view.recallScope},p.id);
          expect(t.recalled?.map(r=>r.topicId)).toEqual([old.id]);
          expect(t.answer).toBeTruthy();
          expect(t.answer).not.toMatch(/【接话】|【回答】|【等对方说完】|角色小传/);
        }
        return;
      }
      for (const p of CHAT_PERSONAS) {
        expect((await ask(p.name,inputFor(opening),p.id)).answer).toBeTruthy();
      }
      for (const message of ['邻桌那位把手机扣着，我发现他的锁屏换成了一只鹦鹉。','刚路过小卖部，老板塞给我俩橘子。','哈哈哈哈我把洗衣液放冰箱了。']) {
        expect((await ask(message,inputFor(message))).answer).toBeTruthy();
      }
      for (const [message,canWait] of [
        ['我想想。',true],['你接着说。',false],['我还没讲完，等下。',true],
        ['我想想，还是你先说吧。',false],['后来他跟我说“让我想想”。你信吗？',false],
      ] as const) {
        const t = await ask(message,inputFor(message,seed(repos,opening,'你怎么发现的？')));
        expect(t.answer || (canWait && t.waiting)).toBeTruthy();
      }
      const original = '我们把天台上的那盆花叫作纸风车。';
      seed(repos,original);
      saveLocalMemory(repos,{enabled:false,home:false,allowed:[],hidden:[],recallAll:true,
        recipient:{...target,baseUrl:preset.baseUrl,protocol:preset.protocol}});
      const input = inputFor('你还记得天台上的那盆花叫什么吗？',undefined,true);
      const view = preview(repos,input);
      expect(view.recalled?.map(t=>t.message)).toEqual([original]);
      const remembered = await ask('自动回想',{...input,recallScope:view.recallScope});
      expect(remembered.answer).toContain('纸风车');
      expect(remembered.recalled).toHaveLength(1);
    });
  } finally { console.log({calls}); }
});
