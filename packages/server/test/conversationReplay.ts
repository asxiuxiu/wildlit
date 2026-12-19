import { randomUUID } from 'node:crypto';
import { openStore, type Repos } from '@inkframe/db';
import { TopicStartSchema, type ProviderPreset, type Topic, type TopicStart } from '@inkframe/shared';
import { createInMemoryBackend, setDevKeyResolver, setSecretsBackend } from '../src/secrets';
import { startTurn, runTopic } from '../src/services/topics';
import { previewConversation } from '../src/services/topicRecall';
import { distractions, histories, type Scene } from './conversationCases';

export const mockProvider = {
  baseUrl:'https://offline.invalid', protocol:'openai-chat', modelId:'offline', apiKey:'fixture',
} as const;

type Provider = Pick<ProviderPreset,'baseUrl' | 'protocol' | 'headers'> & { modelId:string; apiKey:string };

// 不走桌面启动或工作区恢复。仅真实跑测入口可以提供另一组已选定的模型配置。
export async function withReplay(provider:Provider, run:(repos:Repos) => Promise<void>, file = ':memory:') {
  const repos = openStore(file);
  try {
    setDevKeyResolver(null);
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('replay', provider.apiKey);
    setSecretsBackend(backend);
    const { baseUrl,protocol,headers,modelId } = provider;
    repos.sources.insert({id:'replay',name:'replay',baseUrl,protocol,headers,
      models:[{id:modelId,displayName:modelId,contextWindow:null}]});
    await run(repos);
  } finally {
    setSecretsBackend(null);
    repos.db.close();
  }
}

export function inputFor(message:string, previous?:Topic, recall = false):TopicStart {
  return TopicStartSchema.parse({ id:previous?.id ?? randomUUID(), turnId:randomUUID(), revision:previous?.revision ?? 0,
    purpose:'collect', message, chat:true, mode:'follow', branch:'', only:false, organize:false, exclude:[], sources:[], recall });
}

// 直接写入固定的前情，不用模型生成。日期固定，避免排序受运行速度影响。
export function seed(repos:Repos, message:string, answer = '这是旧话里的模拟回答。', previous?:Topic, branch = '') {
  const topic = startTurn(repos,{...inputFor(message,previous),branch},true);
  const turn = topic.turns.at(-1)!;
  turn.at = new Date(Date.UTC(2024,0,topic.turns.length)).toISOString();
  turn.answer = answer;
  return repos.topics.save(topic)!;
}

export function authorize(repos:Repos, recall:string[]) {
  const { baseUrl,protocol,models } = repos.sources.get('replay')!;
  const recipient = {sourceId:'replay',modelId:models[0]!.id,baseUrl,protocol};
  repos.settings.putMany({topicMemory:JSON.stringify({enabled:false,home:false,allowed:[],hidden:[],recall,recipient})});
}

export function preview(repos:Repos, input:TopicStart) {
  const topic = startTurn(repos,input,true);
  return previewConversation(repos,topic,topic.turns.at(-1)!,true,
    {sourceId:'replay',modelId:repos.sources.get('replay')!.models[0]!.id});
}

export function reply(repos:Repos, topic:Topic, modelId:string, complete:Parameters<typeof runTopic>[4], variant?:'standard'|'light') {
  const unexpected = async ():Promise<never> => { throw new Error('回放不允许查新闻'); };
  return runTopic(repos,topic.id,{sourceId:'replay',modelId,task:'reply',turnId:topic.turns.at(-1)!.id,
    revision:topic.revision},undefined,complete,unexpected,unexpected,variant);
}

// 限定来源也走正式的范围检查，不把评审者选的原话直接塞进提示。
export function prepare(repos:Repos, scene:Scene, message:string, mode:'原题' | '无旧话' | '指定' | '检索') {
  let source:Topic | undefined;
  for (const text of histories[scene.id] ?? []) {
    source = seed(repos,text,undefined,source,scene.id === '12' ? '另一支' : '');
  }
  const allowed = source ? [source.id] : [];
  if (mode === '检索') for (const text of distractions) allowed.push(seed(repos,text).id);
  authorize(repos,allowed);
  const history = seed(repos,scene.opening,scene.answer);
  const input = inputFor(message,history,allowed.length > 0 && mode !== '无旧话');
  return { input, view:preview(repos,input) };
}
