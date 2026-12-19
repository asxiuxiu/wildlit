import { recallEntries } from '@inkframe/core';
import type { Repos } from '@inkframe/db';
import { TopicMemorySchema, type RecallHistory, type RecallHistoryQuery } from '@inkframe/shared';
import { recallStamp } from './recallStamp';
import { privateMessage } from './topicResearch';

/** 撤回外发许可后仍可在本机核对旧回复。只返回当时直接发送且现在仍可展开的原话。 */
export function recallHistory(repos:Repos, query:RecallHistoryQuery):RecallHistory {
  const receiver = repos.topics.get(query.topicId);
  const reply = receiver?.turns.find(t => t.id === query.turnId);
  if (!reply?.answer || reply.cleared || reply.excluded || !reply.recalled?.length) return [];
  const raw = repos.settings.getAll().topicMemory;
  const hidden = new Set<string>();
  if (raw !== undefined) {
    try {
      for (const id of TopicMemorySchema.parse(JSON.parse(raw)).hidden) hidden.add(id);
    } catch { return reply.recalled.map(ref => ({...ref,status:'unavailable'})); }
  }
  return reply.recalled.map(ref => {
    const recorded = reply.recallDependencies?.find(d => d.topicId === ref.topicId && d.turnId === ref.turnId);
    if (!recorded) return { ...ref, status:'unknown' };
    const source = repos.topics.get(ref.topicId);
    if (source) for (const {t} of recallEntries(source,hidden)) {
      if (t.id !== ref.turnId) continue;
      if (recallStamp(t) === recorded.stamp && !privateMessage(t.message)) {
        // 标题常是另一轮的首句，可能已经隐藏，不随原话返回。
        return { ...ref, status:'available', at:t.at, message:t.message };
      }
      break;
    }
    return { ...ref, status:'unavailable' };
  });
}
