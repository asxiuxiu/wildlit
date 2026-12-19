import { pathIdeas, pathTurns, TOPIC_ORIGINS, type Idea, type MediaAsset, type StudioReference, type Topic, type TopicTurn } from '@inkframe/shared';
import { materialName } from './brief';

export const guideName = {novel:'小说', image:'图像', video:'视频', game:'游戏'};
export const filters = ['全部','转折','取材','产出'] as const;
type Filter = typeof filters[number];

// 旧版本中某些想法只有通过关联轮次才能判断已经被清理或排除。
export function visibleIdeas(topic:Topic) {
  const available = new Set(topic.turns.filter(t => !t.cleared && !t.excluded && !t.sources.length).map(t => t.id));
  return topic.ideas.filter(i => !i.blocked && !i.source && i.turns.every(id => available.has(id)));
}

export function matchesTrail(topic:Topic, query:string) {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  if (!terms[0]) return true;
  const fields = [topic.title, topic.question, ...topic.branches,
    ...topic.turns.filter(t => !t.cleared && !t.excluded).flatMap(t => [
      t.message, t.answer, t.guide && guideName[t.guide], ...t.sources.map(s => s.title),
      t.origin?.title, t.origin?.link, t.origin && TOPIC_ORIGINS[t.origin.kind],
      ...(t.news?.items ?? []).map(n => n.title),
    ]),
    ...visibleIdeas(topic).flatMap(i => [i.body,materialName(i)]),
  ].join('\n').toLocaleLowerCase();
  return terms.every(term => fields.includes(term));
}

export type Event = {at:string; key:string} & (
  | {kind:'talk'; turn:TopicTurn; ideas:Idea[]}
  | {kind:'develop'; anchor?:string}
  | {kind:'fork'; anchor:string; name:string; developed:boolean}
  | {kind:'adopt'; turn:TopicTurn; ideas:Idea[]}
  | {kind:'choice'; changes:{before:Idea['state']; after:Idea}[]}
  | {kind:'reference'; reference:StudioReference}
  | {kind:'media'; asset:MediaAsset}
);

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
  for (const turn of turns) {
    rows.push({kind:'talk',key:turn.id,at:turn.at,turn,ideas:groups.get(turn.id) ?? []});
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
    const before = new Map(board.ideas.map(i => [i.id,i.state]));
    const changes = (topic.versions[index+1] ?? topic).ideas.flatMap(after => {
      const old = before.get(after.id);
      if (!old || old === after.state || !visible.has(after.id) || after.blocked || after.source) return [];
      recorded.add(after.id);
      return [{before:old,after}];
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
