import { expect, it } from 'vitest';
import { devKeyForPreset, readAllPresets, readDevKeys } from '../src/presets';
import { completeChat } from '../src/providers/chat';
import { startTurn } from '../src/services/topics';
import { scenes, histories, distractions } from './conversationCases';
import { prepare, reply, withReplay } from './conversationReplay';

// pnpm test:real 和默认测试都不主动增加这批请求。
it.skipIf(import.meta.env.MODE !== 'conversation-real')('固定合成前情，比较接话和回想范围', async () => {
  const { INKFRAME_CONFIG_DIR:dir, INKFRAME_REAL_PRESET:key, INKFRAME_REAL_MODEL:modelId } = process.env;
  if (!dir?.trim() || !key || !modelId) throw new Error('请指定 INKFRAME_CONFIG_DIR、INKFRAME_REAL_PRESET 和 INKFRAME_REAL_MODEL。');
  const preset = readAllPresets(dir).find(p => p.key === key && p.models.some(m => m.id === modelId));
  if (!preset) throw new Error('选定的预设或模型不存在，未改用其他来源。');
  const apiKey = devKeyForPreset(readDevKeys(dir),preset);
  if (!apiKey) throw new Error('指定预设没有可用的本机配置。');

  let calls = 0, tokensIn = 0, tokensOut = 0, finished = 0;
  const signal = AbortSignal.timeout(240_000);
  let exhausted = false;
  console.log('合成输入，目标 14 个答复，含复核至多 16 次请求，4 分钟上限。');
  try {
    await withReplay({...preset,modelId,apiKey},async repos => {
      for (const scene of scenes.filter(s => ['01','02','04','07','11'].includes(s.id))) {
        for (const [i,message] of scene.next.entries()) {
          const compare = i === 0 && ['07','11'].includes(scene.id);
          for (const mode of compare ? ['无旧话','指定','检索'] as const : ['原题'] as const) {
            const { input,view } = prepare(repos,scene,message,mode);
            const target = histories[scene.id]?.at(-1);
            const selected = (view.recalled ?? []).map(r => r.message);
            if (mode === '无旧话') expect(selected).toEqual([]);
            if (mode === '指定') expect(selected).toEqual([target]);
            const from = selected.map(s => s === target ? '本组' : '干扰' + (distractions.indexOf(s) + 1));
            const topic = startTurn(repos,input);
            const before = calls, start = performance.now();
            const result = await reply(repos,topic,modelId,async request => {
              if (signal.aborted || calls >= 16) {
                exhausted = true;
                throw new Error('回放预算已用完');
              }
              calls++;
              const response = await completeChat({...request,signal,
                fetchImpl:(url,init) => fetch(url,{...init,redirect:'error'})});
              tokensIn += response.usage.tokensIn;
              tokensOut += response.usage.tokensOut;
              return response;
            });
            const turn = result.turns.at(-1)!;
            expect(turn.answer || (scene.id === '01' && !i && turn.waiting)).toBeTruthy();
            expect(turn.recalled ?? []).toEqual((view.recalled ?? []).map(({topicId,turnId}) => ({topicId,turnId})));
            finished++;
            console.log(scene.id + (i ? '乙' : '甲'),mode,from.join('/') || '无',calls-before,
              Math.round(performance.now()-start) + 'ms',turn.answer ?? '（已读，留白）');
          }
        }
      }
    });
    expect(finished).toBe(14);
  } catch (error) {
    if (exhausted || signal.aborted) throw new Error('到达回放的请求或时间上限，已停止。');
    throw error;
  } finally {
    console.log({finished,remaining:14-finished,calls,tokensIn,tokensOut});
  }
});
