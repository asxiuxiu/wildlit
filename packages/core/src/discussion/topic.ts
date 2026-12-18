import type { Topic, TopicSource, TopicTurn } from '@inkframe/shared';

export function hasRoot(source: TopicSource, id: string) {
  return source.kind === 'topic' && (source.id === id || source.roots?.includes(id));
}

/** 删除来源时一并处理派生回复、自动整理和历史版本，保留独立撰写的原话。 */
export function scrubTopic(topic: Topic, id: string): boolean {
  const affected = new Set<string>();
  for (const turn of topic.turns) {
    if (!turn.sources.some(source => hasRoot(source, id))) continue;
    affected.add(turn.id);
    turn.sources = turn.sources.filter(source => !hasRoot(source, id));
    delete turn.answer;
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
  return /(?:别|不再|不要|不用|暂停|停止|不想)(?:再|继续|帮我|给我|做)?(?:分析|整理|追问|提问|问了|问我|构思|推测|推荐)|只(?:想|是)?(?:听|聊)|陪我聊聊/.test(message);
}

export function isCorrection(message: string) {
  return /更正|说错了|理解错|改口|我收回|我改主意|其实|并非|不是.{1,40}是/.test(message);
}

export function topicContext(topic: Topic, turn: TopicTurn) {
  const before = topic.turns.slice(0, topic.turns.findIndex(t => t.id === turn.id));
  const start = turn.from ? before.findIndex(t => t.id === turn.from) : 0;
  const focus = topic.ideas.find(i => i.id === turn.focus && (!i.branch || i.branch === turn.branch));
  const excluded = new Set(turn.exclude);
  const unavailable = new Set(topic.turns.filter(t => t.excluded || t.sources.length || t.cleared || excluded.has(t.id)).map(t => t.id));
  const wrong = new Set(topic.ideas.filter(i => i.state === 'wrong').flatMap(i => i.turns));
  const ordered = before.filter((t, i) => !turn.only && start >= 0 && i >= start && t.branch === turn.branch
    && !unavailable.has(t.id) && (!t.chat || !!t.answer) && (!focus || focus.turns.includes(t.id) || t.focus === focus.id));
  const selected = new Set<string>();
  let budget = 10000;
  const newest = [...ordered].reverse();
  // 点名旧回复或紧接着追问某条报道时，沿用可见的检索摘要，不重复发送检索词和网址。
  const follow = turn.replyTo ? ordered.find(t => t.id === turn.replyTo)
    : /报道|[这那]篇|第.{1,3}条|出处|来源|摘要|\[\d+\]/.test(turn.message) ? newest[0] : undefined;
  const origin = follow?.newsFrom ? ordered.find(t => t.id === follow.newsFrom) : follow;
  const reports = follow?.answer && !wrong.has(follow.id) && origin?.answer && !wrong.has(origin.id)
    ? origin.news?.items.map(({ url: _url,...report }) => report) : undefined;
  // 只在本轮允许的范围内优先保留作者点中的回复。
  for (const t of [...newest.filter(t => t.id === turn.replyTo), ...newest.filter(t => t.correction), ...newest]) {
    if (selected.has(t.id)) continue;
    const size = t.message.length + (t.answer?.length ?? 0) +
      (reports && t === origin ? JSON.stringify(reports).length : 0);
    if (size > budget) continue;
    budget -= size;
    selected.add(t.id);
  }
  const history = ordered.filter(t => selected.has(t.id)).map(t => ({
    id: t.id, message: t.message, ...(!wrong.has(t.id) && t.answer ? { answer: t.answer } : {}), correction: t.correction,
    ...(!wrong.has(t.id) && t.answer && t.personaName ? { personaName:t.personaName } : {}),
    ...(t.id === turn.replyTo && !wrong.has(t.id) && t.answer ? { selected: true as const } : {}),
    ...(reports && t === origin ? { reports } : {}),
  }));
  const known = new Set(history.map(t => t.id));
  const board = topic.ideas.filter(i => !turn.only && !excluded.has(i.id) && !i.blocked
    && (topic.purpose === 'plan' || turn.organize || i.id === focus?.id || i.state !== 'proposed')
    && !i.check && i.kind !== 'reference' && i.state !== 'wrong' && i.state !== 'parked'
    && !i.turns.some(id => unavailable.has(id) || wrong.has(id))
    && (!i.branch || i.branch === turn.branch)
    && (i.id === focus?.id || (!focus && i.turns.every(id => known.has(id))) ||
      (topic.purpose === 'plan' && !turn.from && i.state === 'decided' && (!focus || !i.branch))))
    .sort((a,b) => Number(b.id === focus?.id) - Number(a.id === focus?.id))
    .filter(i => { if (i.body.length > budget) return false; budget -= i.body.length; return true; })
    .map(({ id, body, kind, state, origin, branch, time }) => ({ id, body, kind, state, origin, branch, time }));
  const materials = turn.sources.map(({ title, attribution, excerpt }) => ({ title, attribution, excerpt }));
  return { history, board, materials, branch: turn.branch, message: turn.message };
}
