import { createHash } from 'node:crypto';
import { recallableTurnIds, recallCandidates, recallIntent, topicContext } from '@inkframe/core';
import { hasRecallScope, sameRecipient, unverifiedRecallTurns, type ModelRef, type RecallRecipient, type Topic, type TopicMemory, type TopicPreview, type TopicTurn } from '@inkframe/shared';
import type { Db, Repos, SourceRow } from '@inkframe/db';
import { badRequest } from '../http';
import { asksForProse } from './authorship';
import { replyPolicy } from './topicReply';
import { privateMessage } from './topicResearch';
import { recallIndex } from './recallIndex';
import { recallStamp } from './recallStamp';

type Dependency = NonNullable<TopicTurn['recallDependencies']>[number];
const digest = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key = (r:{topicId:string;turnId:string}) => r.topicId + '/' + r.turnId;
const active = new WeakMap<Db,Set<() => void>>();

// 网络端可能不支持取消，等待过程仍要在每一跳及落库前重新核验。
export function stopStaleRecall(repos:Repos) {
  for (const check of active.get(repos.db) ?? []) check();
}

export async function duringRecall<T>(repos:Repos, validate:()=>void, signal:AbortSignal|undefined, run:(signal:AbortSignal)=>Promise<T>) {
  let jobs = active.get(repos.db);
  if (!jobs) active.set(repos.db,jobs=new Set());
  const controller = new AbortController();
  const check = () => {
    try { validate(); } catch { controller.abort(); }
  };
  jobs.add(check);
  try { return await run(signal ? AbortSignal.any([controller.signal,signal]) : controller.signal); }
  finally { jobs.delete(check); }
}
export const replyEndpoint = (provider:SourceRow, model:string) =>
  digest([provider.id,model,provider.protocol,provider.baseUrl]);

function recipient(repos:Repos, target?:ModelRef):RecallRecipient | undefined {
  const source = target && repos.sources.get(target.sourceId);
  if (!target || !source || (source.models.length && !source.models.some(m => m.id === target.modelId))) return;
  return { sourceId:source.id,modelId:target.modelId,protocol:source.protocol,baseUrl:source.baseUrl };
}

export function localMemory(repos:Repos) {
  return recallIndex(repos).memory;
}

export function recallCount(repos:Repos, current:string) {
  const index = recallIndex(repos);
  if (!index.memory.recallAll) return repos.topics.recallCount(index.memory.recall ?? [],current);
  if (index.excludes(current)) return 0;
  return index.allowed.size - Number(index.allowed.has(current));
}

export function saveLocalMemory(repos:Repos, data:TopicMemory) {
  const current = localMemory(repos);
  if ((data.revision ?? 0) !== (current.revision ?? 0)) throw badRequest('授权已经变化，请重新打开设置后再试。');
  if (!hasRecallScope(data)) delete data.recipient;
  // 新开全部、移除例外或手选新增项都需要有效接收方。缩小范围不依赖原端点仍然可用。
  const previous = new Set(current.recallAll ? current.recallExcluded : current.recall);
  const excluded = new Set(data.recallExcluded);
  const added = data.recallAll
    ? !current.recallAll || current.recallExcluded?.some(id => !excluded.has(id))
    : data.recall?.some(id => current.recallAll ? previous.has(id) : !previous.has(id));
  if ((added || (data.recipient && !sameRecipient(data.recipient,current.recipient))) &&
      !sameRecipient(data.recipient,recipient(repos,data.recipient))) {
    throw badRequest('接收模型或端点已变化，请重新选择后再授权。');
  }
  data.revision = (current.revision ?? 0)+1;
  repos.settings.putMany({topicMemory:JSON.stringify(data)});
  stopStaleRecall(repos);
  // 在返回成功前清除已撤回的词项。授权量大时按批次让出主线程。
  recallIndex(repos).build();
  return data;
}

export async function warmRecallIndex(repos:Repos) {
  const index = recallIndex(repos);
  index.build();
  while (index.busy) await new Promise<void>(resolve => setImmediate(resolve));
  return index.progress;
}

export function previewConversation(repos:Repos, topic:Topic, turn:TopicTurn, permit = true, target?:ModelRef):TopicPreview {
  const plan = prepareConversation(repos,topic,turn,permit,target);
  return { ...plan.context, ...(plan.scope ? {recallScope:plan.scope} : {}),
    ...(plan.unavailable ? {recallUnavailable:true as const} : {}),
    ...(plan.indexing ? {indexing:plan.indexing} : {}) };
}

/** 预览、直接发送和重试只在这里选材。执行中只复查已选来源，不能悄悄换上一批新候选。 */
export function prepareConversation(repos:Repos,topic:Topic,turn:TopicTurn,permit:boolean,target?:ModelRef) {
  const index = recallIndex(repos);
  const { memory,watch } = index;
  const epoch = watch.read();
  const uncertain = unverifiedRecallTurns(topic.turns);
  const isolated = { ...topic,turns:topic.turns.map(t => {
    // 旧版没有记录转述链。无法证明后续旧回复独立时，只允许在原界面回看。
    return t.recalled?.length || t.recallDependencies?.length || uncertain.has(t.id)
      ? {...t,excluded:true} : t;
  }) };
  const local = topicContext(isolated,turn);
  const policy = replyPolicy(topic,turn,local);
  const enabled = !!(permit && turn.recall && turn.chat && !index.excludes(topic.id) && !turn.sources.length && !turn.only && !turn.from &&
    !turn.focus && !turn.replyTo && !turn.exclude.length && !turn.branch && !turn.guide && !turn.correction &&
    topic.purpose === 'collect' && !topic.archived && !topic.paused && turn.mode === 'follow' &&
    recallIntent(turn.message) !== 'skip' && policy.canRecall && !asksForProse(turn.message) &&
    sameRecipient(memory.recipient,recipient(repos,target)));
  const old = new Map<string,Topic>();
  const attempted = new Set<string>();
  const rejected = new Set(memory.dismissed?.filter(r => r.inTopic === topic.id).map(key));
  let bytes = 0;
  function read(id:string) {
    if ((!enabled && !turn.sources.length) || id === topic.id || !index.allowed.has(id)) return;
    if (old.has(id)) return old.get(id);
    if (attempted.size >= 12 || attempted.has(id)) return;
    attempted.add(id);
    const size = watch.bytes(id);
    if (!size || size > 2*1024*1024 || size + bytes > 4*1024*1024) return;
    bytes += size;
    try {
      const source = repos.topics.get(id);
      if (source) old.set(id,source);
      return source;
    } catch { return; }
  }

  const valid = new Map<string,Map<string,string>>();
  function allowed(ref:Dependency) {
    if (rejected.has(key(ref))) return false;
    let evidence = valid.get(ref.topicId);
    if (!evidence) {
      const source = read(ref.topicId);
      if (!source) return false;
      const ids = recallableTurnIds(source,{...memory,recallAll:false,recall:[source.id]});
      evidence = new Map(source.turns.filter(t=>ids.has(t.id) && !privateMessage(t.message))
        .map(t=>[t.id,recallStamp(t)]));
      valid.set(source.id,evidence);
    }
    return evidence.get(ref.turnId) === ref.stamp;
  }

  // 先排除一切依赖旧话的轮次，再按最近可见的依赖恢复。没有版本凭据的旧回复只能在本机回看。
  const retained = new Set<string>();
  if (enabled) {
    for (let i=topic.turns.findIndex(t=>t.id===turn.id)-1; i>=0; --i) {
      const t = topic.turns[i]!;
      if (t.branch || t.excluded || t.cleared || uncertain.has(t.id) || !t.recallDependencies?.length ||
          t.recalled?.some(r => !t.recallDependencies!.some(d => key(d) === key(r)))) continue;
      if (t.recallDependencies.every(allowed)) retained.add(t.id);
    }
  }
  const visible = retained.size ? { ...topic,turns:isolated.turns.map((t,i) => retained.has(t.id) ? topic.turns[i]! : t) } : isolated;
  let context:TopicPreview = retained.size ? topicContext(visible,turn) : local;
  const required = new Map<string,Dependency>();
  const used = new Set(context.history.map(t=>t.id));
  const cards = new Set(context.board.map(c=>c.id));
  for (const idea of topic.ideas) if (cards.has(idea.id)) for (const id of idea.turns) used.add(id);
  for (const t of topic.turns) if (retained.has(t.id) && used.has(t.id)) {
    for (const ref of t.recallDependencies!) required.set(key(ref),ref);
  }
  let indexing:TopicPreview['indexing'];
  if (enabled && replyPolicy(topic,turn,context).canRecall) {
    const hits = index.find(topic,context).flatMap(id=>read(id) ?? []);
    if (index.busy) indexing = index.progress;
    // read 已逐个核对来源。纯计算只接收本轮的有限候选，避免反复遍历整份许可或例外。
    const selected = recallCandidates(hits,{...memory,recallAll:false,recall:hits.map(t=>t.id)},topic,turn,context)
      .filter(r=>!privateMessage(r.message) && !rejected.has(key(r)));
    if (selected.length) context = { ...context,recalled:selected.map(({topicId,turnId,message}) => {
      const original = old.get(topicId)!.turns.find(t=>t.id===turnId)!;
      required.set(key({topicId,turnId}),{topicId,turnId,stamp:recallStamp(original)});
      return {topicId,turnId,message,at:original.at};
    }) };
  }
  const scope = turn.recall ? digest([topic.id,turn.id,turn.message,turn.branch,memory.revision,memory.recipient,
    context.history.map(t=>t.id),context.board.map(c=>c.id),context.recalled,[...required.values()]]) : undefined;
  if ((turn.recallScope && turn.recallScope !== scope) || required.size > 32) {
    context = local;
    required.clear();
  }
  // 手工选的 AI 卡也可能转述旧话。卡片自身的版本无法证明它所依据的上游原话仍可发送。
  for (const link of turn.sources) {
    if (link.kind !== 'topic') continue;
    const source = repos.topics.get(link.id);
    const idea = source?.ideas.find(i => i.id === link.item);
    if (!source || !idea || idea.origin === 'author') continue;
    const unknown = unverifiedRecallTurns(source.turns);
    const invalid = () => badRequest('这条摘录引用的旧话已变化或未获授权。请移除摘录，或核对来源和接收模型后重新选择。');
    for (const t of source.turns) {
      if (!idea.turns.includes(t.id)) continue;
      if (unknown.has(t.id) || t.recalled?.some(r => !t.recallDependencies?.some(d => key(d) === key(r)))) throw invalid();
      for (const ref of t.recallDependencies ?? []) {
        if (index.excludes(topic.id) || index.excludes(source.id) || !allowed(ref) ||
            memory.dismissed?.some(r => r.inTopic === source.id && key(r) === key(ref)) ||
            (target && !sameRecipient(memory.recipient,recipient(repos,target)))) throw invalid();
        required.set(key(ref),ref);
        if (required.size > 32) throw invalid();
      }
    }
  }
  const dependencies = [...required.values()];
  const sources = new Set(dependencies.map(r=>r.topicId));
  function validate() {
    const now = watch.read();
    if (target && now.provider !== epoch.provider && watch.receiverChanged(target.sourceId,epoch.provider)) {
      throw badRequest('接收模型或服务地址已变化。请重新选择后重试。');
    }
    if (now.external !== epoch.external || watch.touched(topic.id,epoch.seq)) {
      throw badRequest('话题已变化，请检查本轮范围后重试。');
    }
    if (dependencies.length && (now.policy !== epoch.policy || [...sources].some(id=>watch.touched(id,epoch.seq)) ||
        turn.sources.some(s=>s.kind === 'topic' && watch.touched(s.id,epoch.seq)))) {
      throw badRequest('旧话题或授权已变化。请检查本轮范围后重试。');
    }
  }
  return {context,scope,indexing,dependencies,validate,unverified:uncertain.has(turn.id),unavailable:enabled && index.unavailable};
}
