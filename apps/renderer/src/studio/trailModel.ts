import { pathIdeas, pathTurns, visibleIdeas, type Idea, type MediaAsset, type StudioReference, type Topic, type TopicTurn } from '@inkframe/shared';
export { guideName, matchesTrail, visibleIdeas } from '@inkframe/shared';

export const filters = ['全部','转折','取材','产出'] as const;
type Filter = typeof filters[number];

export type Event = {at:string; key:string} & (
  | {kind:'talk'; turn:TopicTurn; ideas:Idea[]; previous?:TopicTurn}
  | {kind:'develop'; anchor?:string}
  | {kind:'fork'; anchor:string; name:string; developed:boolean}
  | {kind:'adopt'; turn:TopicTurn; ideas:Idea[]}
  | {kind:'choice'; changes:{before:Idea['state']; beforeBody?:string; after:Idea}[]}
  | {kind:'reference'; reference:StudioReference}
  | {kind:'media'; asset:MediaAsset}
);

export const trailPage = 48;
// 长链保留开头和近期记录，逐批往回展开。先筛选再折叠，避免数量泄露其他分支。
export function trailWindow(rows:Event[], limit:number) {
  const gap = Math.max(0, rows.length - limit);
  return { head:rows.slice(0,3), gap, tail:rows.slice(3 + gap) };
}

// 版本时间是改动之前的保存时间。只用它排序旧稿，不把它冒充做决定的时刻。
export function revisions(topic:Topic) {
  const previous = new Map<string,Idea[]>();
  for (const board of [...topic.versions, topic]) for (const item of board.ideas) {
    if (item.source || item.blocked) continue;
    const list = previous.get(item.id) ?? [];
    const last = list.at(-1);
    if (!last || last.state !== item.state || last.body !== item.body || last.branch !== item.branch || last.kind !== item.kind) {
      list.push(item);
      previous.set(item.id,list);
    }
  }
  return previous;
}

function show(event:Event, filter:Filter, recorded:Set<string>) {
  if (filter === '全部') return true;
  if (filter === '取材') return event.kind === 'reference' ||
    (event.kind === 'talk' && !event.turn.cleared && !event.turn.excluded &&
      (!!event.turn.origin || !!event.turn.news || !!event.turn.sources.length || !!event.turn.recalled?.length));
  if (filter === '转折') return event.kind === 'fork' || event.kind === 'develop' || event.kind === 'choice' ||
    (event.kind === 'talk' && event.turn.correction) ||
    ('ideas' in event && event.ideas.some(i => (!recorded.has(i.id) && ['decided','parked','wrong'].includes(i.state)) || i.check));
  return event.kind === 'media' || event.kind === 'adopt' ||
    (event.kind === 'talk' && event.ideas.some(i => i.state === 'kept' || i.state === 'decided'));
}

export function timeline(topic:Topic, branch:string | undefined, filter:Filter,
  references:StudioReference[], assets:MediaAsset[]) {
  const rows:Event[] = [];
  const turns = branch === undefined ? topic.turns : pathTurns(topic,branch);
  const selected = new Map(turns.map(t => [t.id,t]));
  const ancestors = new Set(turns.map(t => t.branch));
  const route = branch === undefined ? null : new Set(pathIdeas(topic,branch,turns).map(i => i.id));
  const groups = new Map<string,Idea[]>();
  const adoptions = new Map<string,Idea[]>();
  const visible = new Set<string>();
  for (const idea of visibleIdeas(topic)) {
    if (!selected.has(idea.batch) || (route && !route.has(idea.id))) continue;
    visible.add(idea.id);
    const id = idea.adopted ? [idea.batch,idea.adopted.at,idea.adopted.start,idea.adopted.end,idea.origin].join('/') : idea.batch;
    const target = idea.adopted ? adoptions : groups;
    const list = target.get(id) ?? [];
    list.push(idea);
    target.set(id,list);
  }
  const anchors = new Map(topic.forks?.map(f => [f.name,f.turnId]));
  const previous = new Map<string,TopicTurn>();
  const seen = new Map<string,TopicTurn>();
  for (const turn of turns) {
    const event:Event = {kind:'talk',key:turn.id,at:turn.at,turn,ideas:groups.get(turn.id) ?? []};
    if (turn.correction && !turn.only && !turn.excluded && !turn.cleared) {
      // 相邻不代表因果。只有明确引用时才称作引用，分岔后首轮只能回看当时的锚点。
      const anchor = anchors.get(turn.branch);
      const prior = turn.replyTo ? seen.get(turn.replyTo) : previous.get(turn.branch) ?? (anchor ? seen.get(anchor) : undefined);
      if (prior && (prior.branch === turn.branch || prior.id === anchor) && !prior.cleared && !prior.excluded &&
          !turn.exclude.includes(prior.id) && !prior.studioNote && !prior.sources.length &&
          !prior.recalled?.length && !prior.recallDependencies?.length) event.previous = prior;
    }
    rows.push(event);
    seen.set(turn.id,turn);
    previous.set(turn.branch,turn);
  }
  let developed = false;
  for (const fork of topic.forks ?? []) {
    if (branch === undefined || fork.name === branch || ancestors.has(fork.name)) {
      const start = topic.developed?.at === fork.at && topic.developed.turnId === fork.turnId;
      developed ||= start;
      rows.push({kind:'fork',key:'fork/'+fork.name,at:fork.at,anchor:fork.turnId,name:fork.name,developed:start});
    }
  }
  if (!developed && topic.developed && (!topic.developed.turnId || selected.has(topic.developed.turnId))) {
    rows.push({kind:'develop',key:'develop',at:topic.developed.at,anchor:topic.developed.turnId});
  }
  for (const [key,ideas] of adoptions) {
    const item = ideas[0]!;
    rows.push({kind:'adopt',key:'adopt/'+key,at:item.adopted!.at,turn:selected.get(item.batch)!,ideas});
  }
  // 每个快照是修改前的状态。和下一个快照比对，只记录可追溯的取舍。
  const recorded = new Set<string>();
  topic.versions.forEach((board,index) => {
    if (!board.changedAt) return;
    const before = new Map(board.ideas.map(i => [i.id,i]));
    const changes = (topic.versions[index+1] ?? topic).ideas.flatMap(after => {
      const old = before.get(after.id);
      if (!old || (old.state === after.state && old.body === after.body) || !visible.has(after.id)) return [];
      if ([old,after].some(item => item.blocked || item.source ||
        (branch !== undefined && item.branch && item.branch !== branch && !item.turns.every(id => selected.get(id)?.branch === item.branch)) ||
        item.turns.some(id => {
          const t = selected.get(id);
          return !t || t.excluded || t.cleared || t.sources.length;
        }))) return [];
      recorded.add(after.id);
      return [{before:old.state, ...(old.body === after.body ? {} : {beforeBody:old.body}), after}];
    });
    if (changes.length) rows.push({kind:'choice',key:'choice/'+index,at:board.changedAt,changes});
  });
  for (const asset of assets) {
    if (branch !== undefined && asset.branch !== undefined && asset.branch !== branch) continue;
    rows.push({kind:'media',asset,key:'asset/'+asset.id,at:asset.createdAt});
  }
  // 参考板在所有分支共用。旧版没有加入时间的条目放在末尾单独标明。
  for (const reference of references) {
    rows.push({kind:'reference',key:'ref/'+reference.id,at:reference.createdAt ?? '',reference});
  }
  return rows.filter(e => show(e,filter,recorded)).sort((a,b) => {
    if (!a.at || !b.at) return Number(!a.at) - Number(!b.at);
    return Date.parse(a.at) - Date.parse(b.at);
  });
}
