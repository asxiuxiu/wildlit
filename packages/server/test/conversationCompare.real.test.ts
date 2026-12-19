import { randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { devKeyForPreset, readAllPresets, readDevKeys } from '../src/presets';
import { completeChat } from '../src/providers/chat';
import { startTurn } from '../src/services/topics';
import { authorize, inputFor, preview, reply, seed, withReplay } from './conversationReplay';
import { histories, scenes } from './conversationCases';

// 只用合成事件，固定双方发言及获准材料。答案与版本对照表分开打印，便于先读完再揭晓。
const pairs = [
  ['P1','新搬来的楼上住户，走路总绕开一块地板。','你怎么发现的？','我想想。'],
  ['P2','新搬来的楼上住户，走路总绕开一块地板。','你怎么发现的？','你接着说。'],
  ['P3','我把旧冰箱送走后才知道，原来厨房这么安静。','它之前一直在响。','你也有过这种经历吗？'],
  ['P4','杂货店橱窗里摆了一排没装照片的相框。','你停下来看了？','店主每天都把其中一个摆正。说不上来。'],
  ...['07','11'].flatMap(id => {
    const scene = scenes.find(s => s.id === id)!;
    return scene.next.slice(0,id === '07' ? 1 : 2).map((message,i) =>
      [id+(i?'乙':'甲'),scene.opening,scene.answer,message,histories[id]!.at(-1)!]);
  }),
];

it.skipIf(import.meta.env.MODE !== 'conversation-compare')('单模型、相同材料、两版随聊提示，每组随机排序', async () => {
  const { INKFRAME_CONFIG_DIR:dir, INKFRAME_REAL_PRESET:key, INKFRAME_REAL_MODEL:modelId } = process.env;
  if (!dir?.trim() || !key || !modelId) throw new Error('请指定开发配置目录、预设和模型。');
  const preset = readAllPresets(dir).find(p=>p.key === key && p.models.some(m=>m.id === modelId));
  if (!preset) throw new Error('指定的预设或模型不存在，未改用其他来源。');
  const apiKey = devKeyForPreset(readDevKeys(dir),preset);
  if (!apiKey) throw new Error('指定预设没有可用的本机配置。');
  const signal = AbortSignal.timeout(240_000);
  const order:string[] = [];
  let calls = 0, tokensIn = 0, tokensOut = 0, finished = 0;
  console.log('仅合成材料，14 个答复，含复核最多 16 次请求，4 分钟上限。');
  try {
    await withReplay({...preset,modelId,apiKey},async repos => {
      for (const [id,opening,answer,message,old] of pairs) {
        const source = old && seed(repos,old);
        authorize(repos,source ? [source.id] : []);
        const variants = ['standard','light'] as const;
        const first = randomInt(2);
        order.push(id + (first ? '甲' : '乙'));
        const prompts = new Set<string>();
        const contents = new Set<string>();
        for (let i=0; i<2; ++i) {
          const input = inputFor(message!,seed(repos,opening!,answer),!!source);
          const view = preview(repos,input);
          expect(view.recalled?.map(r=>r.message) ?? []).toEqual(old && id !== '11乙' ? [old] : []);
          const topic = startTurn(repos,{...input,recallScope:view.recallScope});
          const start = performance.now(), before = calls;
          const result = await reply(repos,topic,modelId,async request => {
            if (signal.aborted || calls >= 16) throw new Error('达到回放上限。');
            if (calls === before) {
              prompts.add(request.system);
              contents.add(JSON.stringify(request.messages));
              if (contents.size !== 1) throw new Error('两版输入不同，已停止。');
            }
            calls++;
            const response = await completeChat({...request,signal,followRedirects:false});
            tokensIn += response.usage.tokensIn;
            tokensOut += response.usage.tokensOut;
            return response;
          },variants[(first+i)%2]);
          const last = result.turns.at(-1)!;
          expect(last.answer || (id === 'P1' && last.waiting)).toBeTruthy();
          expect(last.recalled ?? []).toEqual((view.recalled ?? []).map(({topicId,turnId})=>({topicId,turnId})));
          finished++;
          console.log(id, i?'乙':'甲',calls-before,Math.round(performance.now()-start)+'ms',last.answer ?? '（已读，留白）');
        }
        expect(prompts.size).toBe(2);
        expect(contents.size).toBe(1);
      }
    });
    expect(finished).toBe(14);
  } finally {
    console.log('精简版位置',order.join(' '));
    console.log({finished,calls,tokensIn,tokensOut});
  }
});
