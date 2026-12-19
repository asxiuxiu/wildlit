import { recallableTurnIds, recallCandidates, topicContext } from '@inkframe/core';
import { TopicMemorySchema, type Topic, type TopicMemory, type TopicPreview, type TopicTurn } from '@inkframe/shared';
import type { Repos } from '@inkframe/db';
import { asksForProse } from './authorship';
import { replyPolicy } from './topicReply';
import { privateMessage } from './topicResearch';

export function localMemory(repos:Repos):TopicMemory {
  const raw = repos.settings.getAll().topicMemory;
  try { return TopicMemorySchema.parse(JSON.parse(raw ?? '{}')); }
  catch { return { enabled:false, home:false, allowed:[], hidden:[] }; }
}

// 预览和真实请求从同一白名单重新求值。旧话题可撤回，不能从同步来的指针反推权限。
export function previewConversation(repos:Repos, topic:Topic, turn:TopicTurn, permit = true):TopicPreview {
  if (!turn.recall && !topic.turns.some(t => t.recalled?.length)) return topicContext(topic,turn);
  const memory = localMemory(repos);
  const old = new Map<string,Topic>();
  const { state,wantsNews,guide } = replyPolicy(topic,turn,topicContext(topic,turn));
  const active = permit && !wantsNews && !guide && !state.bounded && !state.noMemory && turn.recall && !topic.paused && turn.mode === 'follow' && !turn.only && !turn.from &&
    !turn.focus && !turn.replyTo && !turn.exclude.length && !turn.branch && !turn.guide && !turn.sources.length;
  if (active) for (const id of new Set(memory.recall)) {
    if (id === topic.id) continue;
    const source = repos.topics.get(id);
    if (source && !source.archived && !source.paused && source.purpose === 'collect') old.set(id,source);
  }
  // 关闭本轮回想或撤权后，不再借历史里的衍生回复、整理卡带回旧话。
  const allowed = new Map<string,Set<string>>();
  for (const id of new Set(topic.turns.flatMap(t => t.recalled?.map(r => r.topicId) ?? []))) {
    const source = old.get(id);
    if (source) allowed.set(id,recallableTurnIds(source,memory));
  }
  const visible = { ...topic, turns:topic.turns.map(t => {
    if (!t.recalled?.some(r => !allowed.get(r.topicId)?.has(r.turnId))) return t;
    return { ...t,excluded:true };
  }) };
  const preview:TopicPreview = topicContext(visible,turn);
  if (!old.size || !turn.chat || turn.sources.length || turn.only || turn.guide || asksForProse(turn.message) ||
      !replyPolicy(topic,turn,preview).canRecall) return preview;
  const selected = recallCandidates([...old.values()],memory,topic,turn,preview)
    .filter(r => !privateMessage(r.message));
  if (selected.length) preview.recalled = selected;
  return preview;
}
