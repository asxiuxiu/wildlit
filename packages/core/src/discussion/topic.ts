import { pathIdeas, pathTurns, type Topic, type TopicSource, type TopicTurn } from '@inkframe/shared';

export function hasRoot(source: TopicSource, id: string | ReadonlySet<string>) {
  if (source.kind !== 'topic') return false;
  return typeof id === 'string' ? source.id === id || source.roots?.includes(id)
    : id.has(source.id) || source.roots?.some(root => id.has(root));
}

/** 删除来源时一并处理派生回复、自动整理和历史版本，保留独立撰写的原话。 */
export function scrubTopic(topic: Topic, id: string | ReadonlySet<string>): boolean {
  const ids = typeof id === 'string' ? new Set([id]) : id;
  if (!ids.size) return false;
  let changed = false;
  for (const version of [topic, ...topic.syncConflicts ?? []]) {
    if (scrubVersion(version, ids)) changed = true;
  }
  return changed;
}

function scrubVersion(topic: Topic, ids: ReadonlySet<string>): boolean {
  const affected = new Set<string>();
  for (const turn of topic.turns) {
    if (!turn.sources.some(source => hasRoot(source, ids)) && !turn.recalled?.some(ref => ids.has(ref.topicId)) &&
        !turn.recallDependencies?.some(ref => ids.has(ref.topicId))) continue;
    affected.add(turn.id);
    turn.sources = turn.sources.filter(source => !hasRoot(source, ids));
    delete turn.recalled;
    delete turn.recallDependencies;
    delete turn.answer;
    delete turn.waiting;
    delete turn.personaName;
    delete turn.news;
    delete turn.newsSuggestion;
    delete turn.newsFrom;
    delete turn.newsMiss;
    turn.cleared = true;
    turn.excluded = true;
    turn.done = true;
  }
  if (!affected.size) return false;
  for (const board of [topic, ...topic.versions]) {
    board.ideas = board.ideas.filter(idea => !idea.turns.some(turn => affected.has(turn)) || (idea.origin === 'author' && !idea.source));
    const ids = new Set(board.ideas.map(item => item.id));
    board.ties = board.ties.filter(tie => ids.has(tie.from) && ids.has(tie.to) && !affected.has(tie.batch));
  }
  return true;
}

export function isPause(message: string) {
  // 只有明确叫停才改变话题的持续状态。叙述中「只听见」和邀请交谈都不算。
  return /(?:别|不再|不要|不用|暂停|停止|不想)(?:再|继续|帮我|给我|做)?(?:分析|整理|追问|提问|问了|问我|构思|推测|推荐)|只(?:想|是)?(?:听我说|听着就好|聊聊|聊一下)(?:[，。！？、\s]|$)/.test(message);
}

export function isCorrection(message: string) {
  return /更正|(?:说|看|听|想|记|认|猜|弄)错了|理解错|改口|我收回|我改主意|并非|其实[^。！？?\n]{1,30}的是(?:我|他|她|你|别人)|(?<!是)不是[^。！？?\n]{1,40}(?:而是|[，,]是)/.test(message);
}

export function topicContext(topic: Topic, turn: TopicTurn) {
  const path = pathTurns(topic,turn.branch);
  const at = path.findIndex(t => t.id === turn.id);
  const before = at < 0 ? [] : path.slice(0,at);
  const start = turn.from ? before.findIndex(t => t.id === turn.from) : 0;
  const ideas = pathIdeas(topic,turn.branch,before);
  const focus = ideas.find(i => i.id === turn.focus);
  const excluded = new Set(turn.exclude);
  const unavailable = new Set(topic.turns.filter(t => t.excluded || t.sources.length || t.cleared || excluded.has(t.id)).map(t => t.id));
  const wrong = new Set(topic.ideas.filter(i => i.state === 'wrong').flatMap(i => i.turns));
  // 世界笔记的原轮只用来追溯。模型只看当前卡片，避免把改定前的文字和待复核设计重新带入。
  const visibleNotes = new Set(before.filter((t,i) => t.studioNote && start >= 0 && i >= start).map(t => t.id));
  const ordered = before.filter((t, i) => !t.studioNote && !turn.only && start >= 0 && i >= start
    && !unavailable.has(t.id) && (!t.chat || !!t.answer || t.waiting) && (!focus || focus.turns.includes(t.id) || t.focus === focus.id));
  const selected = new Set<string>();
  let budget = 10000;
  const newest = [...ordered].reverse();
  // 点名旧回复或紧接着追问某条报道时，沿用可见的检索摘要，不重复发送检索词和网址。
  const follow = turn.replyTo ? ordered.find(t => t.id === turn.replyTo)
    : /报道|[这那]篇|第.{1,3}条|出处|来源|摘要|\[\d+\]/.test(turn.message) ? newest[0] : undefined;
  const origin = follow?.newsFrom ? ordered.find(t => t.id === follow.newsFrom) : follow;
  const reports = follow?.answer && !wrong.has(follow.id) && origin?.answer && !wrong.has(origin.id)
    ? origin.news?.items.map(({ url: _url,...report }) => report) : undefined;
  const eligible = ideas.filter(i => !turn.only && !excluded.has(i.id) && !i.blocked
    && (topic.purpose === 'plan' || turn.organize || i.id === focus?.id || i.state !== 'proposed')
    && !i.check && i.kind !== 'reference' && i.state !== 'wrong' && i.state !== 'parked'
    && !i.turns.some(id => unavailable.has(id) || wrong.has(id)))
    .sort((a,b) => Number(b.id === focus?.id) - Number(a.id === focus?.id));
  const priority = (i:typeof eligible[number]) => i.id === focus?.id ||
    (topic.purpose === 'plan' && !turn.from && i.state === 'decided' && (!focus || !i.branch));
  function include(t?:TopicTurn) {
    if (!t || selected.has(t.id)) return;
    const size = t.message.length + (t.answer?.length ?? 0) +
      (reports && t === origin ? JSON.stringify(reports).length : 0);
    if (size > budget) return;
    budget -= size;
    selected.add(t.id);
  }
  if (turn.replyTo) include(follow);
  const reserved = new Set<string>();
  if (turn.guide) {
    // 长分镜和多轮提示词可能挤掉最初触动作者的细节。先给已定条件和起点留位，
    // 然后才补入其他聊天。发送前预览和实际请求使用同一份预算。
    for (const i of eligible) {
      if (!priority(i) || i.body.length > budget) continue;
      reserved.add(i.id);
      budget -= i.body.length;
    }
    include(newest[0]);
    include(newest.find(t => t.correction));
    include(ordered[0]);
  } else if (topic.purpose === 'collect') {
    // 日常对话同样需要记得话从哪里起。只从本轮可见的历史中保留首尾。
    include(newest[0]);
    include(newest.find(t => t.correction));
    include(ordered[0]);
  }
  newest.filter(t => t.correction).forEach(include);
  newest.forEach(include);
  const history = ordered.filter(t => selected.has(t.id)).map(t => ({
    id: t.id, message: t.message, ...(!wrong.has(t.id) && t.answer ? { answer: t.answer } : {}), correction: t.correction,
    ...(t.waiting ? { waiting:true as const } : {}),
    ...(!wrong.has(t.id) && t.answer && t.personaName ? { personaName:t.personaName } : {}),
    ...(t.id === turn.replyTo && !wrong.has(t.id) && t.answer ? { selected: true as const } : {}),
    ...(reports && t === origin ? { reports } : {}),
  }));
  const known = new Set([...history.map(t => t.id),...visibleNotes]);
  const board = eligible.filter(i => priority(i) || (!focus && i.turns.every(id => known.has(id))))
    .filter(i => {
      if (reserved.has(i.id)) return true;
      if (i.body.length > budget) return false;
      budget -= i.body.length;
      return true;
    })
    .map(({ id, body, kind, state, origin, branch, time }) => ({ id, body, kind, state, origin, branch, time }));
  const materials = turn.sources.map(({ title, attribution, excerpt }) => ({ title, attribution, excerpt }));
  return { history, board, materials, branch: turn.branch, message: turn.message };
}
