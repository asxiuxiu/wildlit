import type { Topic } from '../schemas/topic';

/** 从选中的岔路往前找每个父分支的最后一轮。只确定路径，不代替发送授权。 */
export function pathTurns(topic: Topic, branch: string) {
  const forks = new Map(topic.forks?.map(f => [f.name,f.turnId]));
  const index = new Map(topic.turns.map((t,i) => [t.id,i]));
  const through = new Map([[branch,topic.turns.length]]);
  let current = branch;
  let boundary = topic.turns.length;
  while (current) {
    const anchor = forks.get(current);
    const at = anchor && index.get(anchor);
    if (typeof at !== 'number' || at >= boundary) break;
    const parent = topic.turns[at]!.branch;
    if (through.has(parent)) break;
    through.set(parent,at);
    current = parent;
    boundary = at;
  }
  return topic.turns.filter((turn,i) => i <= (through.get(turn.branch) ?? -1));
}

/** 无锚点的旧分支仍沿用原有共享语义。新分岔只继承起点前的祖先材料、已定共同前提。 */
export function pathIdeas(topic: Topic, branch: string, path?: Topic['turns']) {
  if (!topic.forks?.some(f => f.name === branch)) return topic.ideas.filter(i => !i.branch || i.branch === branch);
  const history = new Map((path ?? pathTurns(topic,branch)).map(t => [t.id,t.branch]));
  return topic.ideas.filter(i => i.branch === branch || (!i.branch && i.state === 'decided') ||
    i.turns.every(id => history.get(id) === i.branch));
}

/** 跨媒介共用，不随创作方向过滤。一次性摘录所在轮次即使改过卡片类型也不带出。 */
export function workItems(topic: Topic, branch: string) {
  const privateTurns = new Set(topic.turns.filter(t => t.excluded || t.cleared || t.sources.length).map(t => t.id));
  return pathIdeas(topic,branch).filter(i => (i.state === 'kept' || i.state === 'decided')
    && !i.source && !i.blocked && i.kind !== 'reading' && i.kind !== 'reference'
    && !i.turns.some(id => privateTurns.has(id)));
}
