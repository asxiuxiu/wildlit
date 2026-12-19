import { expect, it } from 'vitest';
import { devKeyForPreset, readAllPresets, readDevKeys } from '../src/presets';
import { completeChat, type ChatMessage } from '../src/providers/chat';
import { liveChats } from './conversationCases';

// 只改实验报文。正式适配器即使收到空串也会加 system，空串不能当作无系统消息。
function plainTransport(system:string | undefined, history:ChatMessage[]):typeof fetch {
  return async (url,init) => {
    const body = JSON.parse(String(init?.body));
    if (system === undefined) {
      delete body.system;
      if (body.messages[0]?.role === 'system') body.messages.shift();
    }
    const prefix = system && !Object.hasOwn(body,'system') ? [{role:'system',content:system}] : [];
    expect(body.system).toBe(prefix.length ? undefined : system);
    expect(body.messages).toEqual([...prefix,...history]);
    expect(body.tools).toBeUndefined();
    return fetch(url,{...init,body:JSON.stringify(body)});
  };
}

it.skipIf(import.meta.env.MODE !== 'conversation-plain')('对照无系统消息与一句朋友设定，沿用各自真实回答',async()=>{
  const { INKFRAME_CONFIG_DIR:dir, INKFRAME_REAL_PRESET:key, INKFRAME_REAL_MODEL:modelId } = process.env;
  if (!dir?.trim() || !key || !modelId) throw new Error('请指定开发配置目录、预设和模型。');
  const preset = readAllPresets(dir).find(p=>p.key===key && p.models.some(m=>m.id===modelId));
  if (!preset) throw new Error('指定的预设或模型不存在，未改用其他来源。');
  const apiKey = devKeyForPreset(readDevKeys(dir),preset);
  if (!apiKey) throw new Error('指定的预设未配置。');
  const signal = AbortSignal.timeout(360000);
  let calls = 0;
  try {
    for (const {id,lines} of liveChats) {
      for (const system of [undefined,'你是我的朋友']) {
        const history:ChatMessage[] = [];
        for (const message of lines) {
          history.push({role:'user',content:message});
          if (signal.aborted || calls>=14) throw new Error('已到试聊上限。');
          calls++;
          const result = await completeChat({
            model:modelId,baseUrl:preset.baseUrl,protocol:preset.protocol,headers:preset.headers,apiKey,
            system:system ?? '',messages:history,tools:[],maxTokens:3600,timeoutMs:100000,
            signal,followRedirects:false,fetchImpl:plainTransport(system,history),
          }).catch(()=>{ throw new Error('对照请求未完成，请核实预设与本次已完成的条数。'); });
          const answer = result.text.trim();
          expect(answer).toBeTruthy();
          expect(result.toolCalls).toHaveLength(0);
          history.push({role:'assistant',content:answer});
          console.log(JSON.stringify({mode:system ? 'friend':'none',id,message,answer}));
        }
      }
    }
    expect(calls).toBe(14);
  } finally { console.log({calls}); }
});
