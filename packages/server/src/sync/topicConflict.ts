import type { Repos } from '@inkframe/db';
import { scrubTopic } from '@inkframe/core';
import { hasRecallScope, TopicMemorySchema, TopicSchema, type Topic } from '@inkframe/shared';
import type { Row, TableRows } from './merge';

type Version = NonNullable<Topic['syncConflicts']>[number];

/** 两边都读过的内容，任一端排除就不能继续使用。只在并发冲突时合并限制，正常恢复仍按单边修改处理。 */
function applyRestrictions(a: Version, b: Version) {
  const excluded = new Set<string>();
  const blocked = new Set<string>();
  for (const topic of [a, b]) {
    for (const turn of topic.turns) if (turn.excluded || turn.cleared) excluded.add(turn.id);
    for (const board of [topic, ...topic.versions]) for (const idea of board.ideas) {
      if (idea.blocked) blocked.add(idea.id);
      // 另一端可能根本没有这张卡，不能只靠卡片 ID 排除对应原话。
      if (idea.blocked || (board === topic && (idea.check || idea.state === 'wrong' || idea.state === 'parked'))) {
        for (const turn of idea.turns) excluded.add(turn);
      }
    }
  }
  for (const topic of [a, b]) {
    topic.paused = a.paused || b.paused;
    topic.archived = a.archived || b.archived;
    for (const turn of topic.turns) if (excluded.has(turn.id)) turn.excluded = true;
    for (const board of [topic, ...topic.versions]) for (const idea of board.ideas) {
      if (blocked.has(idea.id)) idea.blocked = true;
    }
  }
}

// 重新合并、重试推送时可能只有版本号不同。比较实际内容，副本本身绝不再带一组副本。
function contentOf({ revision: _revision, updatedAt: _updatedAt, ...data }: Version) {
  return JSON.stringify(data);
}

function readVersion(row: Row, purge: ReadonlySet<string>) {
  const topic = TopicSchema.parse(JSON.parse(String(row.content)));
  if (topic.id !== row.id || topic.revision !== row.revision || topic.syncConflicts?.some(v => v.id !== topic.id)) {
    throw new Error('同步话题的标识或版本不一致。');
  }
  return { topic, changed:scrubTopic(topic, purge) };
}

export function cleanTopicRow(row: Row, purge: ReadonlySet<string>): Row {
  const { topic, changed } = readVersion(row, purge);
  if (!changed) return row;
  topic.revision += 1;
  return { ...row, revision: topic.revision, content: JSON.stringify(topic) };
}

export function mergeTopicConflict(local: Row, remote: Row, purge: ReadonlySet<string>): Row {
  const { topic:a } = readVersion(local, purge);
  const { topic:b } = readVersion(remote, purge);
  if (a.id !== b.id) throw new Error('同步话题标识不一致。');
  // 不能因离线续聊把构思稿降回可被回想的积累话题。相同时按时间、版本和内容稳定选择。
  const useA = a.purpose !== b.purpose ? a.purpose === 'plan'
    : a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt
    : a.revision !== b.revision ? a.revision > b.revision
    : JSON.stringify(a) >= JSON.stringify(b);
  const row = useA ? local : remote;
  const { syncConflicts: first = [], ...active } = useA ? a : b;
  const { syncConflicts: second = [], ...other } = useA ? b : a;
  applyRestrictions(active, other);
  const copies = new Map<string, Version>();
  for (const snapshot of [...first, ...second, other]) {
    const key = contentOf(snapshot);
    const prior = copies.get(key);
    if (!prior || prior.updatedAt < snapshot.updatedAt) copies.set(key, snapshot);
  }
  copies.delete(contentOf(active));
  const merged: Topic = active;
  if (copies.size) merged.syncConflicts = [...copies.values()];
  const content = JSON.stringify(merged);
  // 提交前本机已经写回，推送冲突重试时旧基线仍在。不能每次都生成新版本。
  if (merged.revision > other.revision && content === row.content) return row;
  merged.revision = Math.max(a.revision, b.revision) + 1;
  return { ...row, revision: merged.revision, content: JSON.stringify(merged) };
}

/** 同步绕过了删除路由。新冲突也暂停本机许可，避免未采纳版本里的改口被当作不存在。 */
export function reconcileTopicMemory(repos: Repos, local: TableRows, merged: TableRows) {
  const raw = repos.settings.getAll().topicMemory;
  if (!raw) return;
  let memory;
  try { memory = TopicMemorySchema.parse(JSON.parse(raw)); } catch { return; }
  const original = JSON.stringify(memory);
  const deleted = new Set(Object.keys(merged.topic_erasure ?? {}));
  const suspend = new Set(deleted);
  for (const id of new Set([...memory.allowed, ...memory.recall ?? []])) {
    const before = local.topic?.[id];
    const after = merged.topic?.[id];
    if (!after || before?.content === after.content || !String(after.content).includes('"syncConflicts"')) continue;
    const incoming = TopicSchema.parse(JSON.parse(String(after.content))).syncConflicts ?? [];
    const current = before ? TopicSchema.parse(JSON.parse(String(before.content))).syncConflicts ?? [] : [];
    const known = new Set(current.map(contentOf));
    if (incoming.some(version => !known.has(contentOf(version)))) suspend.add(id);
  }
  memory.allowed = memory.allowed.filter(id => !suspend.has(id));
  // 对端的本机例外不随书库传递。全部模式下，同步带来的新对话和实质改动
  // 要在本机逐项恢复，不能因自动纳入绕开另一台设备的限制。仅改修订号不重复暂停。
  if (memory.recallAll) {
    for (const [id,after] of Object.entries(merged.topic ?? {})) {
      const before = local.topic?.[id];
      if (before?.content === after.content || suspend.has(id)) continue;
      const topic = TopicSchema.parse(JSON.parse(String(after.content)));
      if (topic.purpose === 'collect' && (!before ||
          contentOf(TopicSchema.parse(JSON.parse(String(before.content)))) !== contentOf(topic))) suspend.add(id);
    }
    const excluded = new Set(memory.recallExcluded);
    for (const id of suspend) if (!deleted.has(id)) excluded.add(id);
    if (excluded.size) memory.recallExcluded = [...excluded];
  }
  if (memory.recallExcluded) memory.recallExcluded = memory.recallExcluded.filter(id => !deleted.has(id));
  if (memory.recall) memory.recall = memory.recall.filter(id => !suspend.has(id));
  if (!hasRecallScope(memory)) delete memory.recipient;
  if (memory.dismissed) memory.dismissed = memory.dismissed.filter(r => !deleted.has(r.topicId) && !deleted.has(r.inTopic));
  if (JSON.stringify(memory) === original) return;
  memory.revision = (memory.revision ?? 0) + 1;
  repos.settings.putMany({ topicMemory: JSON.stringify(memory) });
}
