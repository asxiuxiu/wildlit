import { randomUUID } from 'node:crypto';
import type { Idea, Topic, TopicAction, TopicOutput, TopicTurn } from '@inkframe/shared';
import { badRequest } from '../http';

export function checkpoint(topic: Topic, reason: string) {
  const { ideas, ties, revision, updatedAt: at } = topic;
  topic.versions.push(structuredClone({ ideas, ties, revision, at, reason, changedAt:new Date().toISOString() }));
}

export function addIdea(topic: Topic, turn: TopicTurn, values: Partial<Idea> & Pick<Idea, 'kind' | 'body' | 'origin'>) {
  const item: Idea = {
    id: randomUUID(), turns: [turn.id], batch: turn.id, branch: turn.branch, time: '',
    state: 'proposed', check: false, touched: false, ...values,
  };
  topic.ideas.push(item);
  return item;
}

export function organize(topic: Topic, turn: TopicTurn, result: TopicOutput, visible: Set<string>) {
  if (turn.done) return;
  const staged = structuredClone(topic);
  const keys = new Map<string,string>();
  for (const id of visible) keys.set(id, id);
  for (const [index, candidate] of result.ideas.entries()) {
    const quote = candidate.kind === 'quote';
    if (quote && !turn.message.includes(candidate.body)) continue;
    if (candidate.kind === 'reference' || candidate.kind === 'correction') continue;
    const branch = turn.branch || (topic.purpose === 'plan' ? candidate.branch ?? '' : '');
    if (branch && !topic.branches.includes(branch)) topic.branches.push(branch);
    const existing = topic.ideas.find(i => i.body === candidate.body && i.branch === branch &&
      (i.kind === candidate.kind || i.state === 'wrong') && (visible.has(i.id) || i.batch === turn.id || i.state === 'wrong'));
    if (existing?.state === 'wrong') continue;
    const idea = existing ?? addIdea(topic, turn, {
      body: candidate.body, kind: candidate.kind, origin: quote ? 'author' : 'ai', branch, time: candidate.time ?? '',
    });
    keys.set(String(index), idea.id);
  }
  for (const proposed of result.ties) {
    const from = keys.get(proposed.from);
    const to = keys.get(proposed.to);
    if (!from || !to || from === to || topic.ties.some(t => t.from === from && t.to === to && t.type === proposed.type)) continue;
    const a = topic.ideas.find(i => i.id === from)!;
    const b = topic.ideas.find(i => i.id === to)!;
    if (a.branch && b.branch && a.branch !== b.branch && proposed.type !== 'other') continue;
    topic.ties.push({ ...proposed, id: randomUUID(), from, to, batch: turn.id, branch: a.branch || b.branch, accepted: false, touched: false });
  }
  if (turn.correction) for (const idea of topic.ideas) {
    if (visible.has(idea.id) && result.revise?.includes(idea.id) && idea.origin !== 'source') {
      if (idea.state === 'proposed' && idea.origin === 'ai' && !idea.touched) idea.state = 'wrong';
      else idea.check = true;
    }
  }
  if (JSON.stringify([topic.ideas,topic.ties]) !== JSON.stringify([staged.ideas,staged.ties])) {
    checkpoint(staged, '第 ' + (topic.turns.indexOf(turn) + 1) + ' 轮整理前');
    topic.versions = staged.versions;
  }
  turn.done = true;
}

function affected(topic: Topic, id: string) {
  const next = new Set([id]);
  for (const current of next) for (const tie of topic.ties) {
    if (!tie.accepted) continue;
    if (tie.type === 'depends' && tie.to === current) next.add(tie.from);
    if (tie.type === 'causes' && tie.from === current) next.add(tie.to);
  }
  for (const idea of topic.ideas) if (idea.id !== id && next.has(idea.id)) idea.check = true;
}

export function editBoard(topic: Topic, action: TopicAction) {
  const item = (id: string) => {
    const idea = topic.ideas.find(i => i.id === id);
    if (!idea) throw badRequest('找不到这条想法，请刷新后再试。');
    return idea;
  };
  const message = (id: string) => {
    const turn = topic.turns.find(t => t.id === id);
    if (!turn) throw badRequest('找不到本轮原话。');
    return turn;
  };
  if (action.op === 'settings') {
    const { title, archived, paused, question } = action;
    topic.title = title ?? topic.title;
    topic.archived = archived ?? topic.archived;
    topic.paused = paused ?? topic.paused;
    topic.question = question ?? topic.question;
    return;
  }
  if (action.op === 'exclude') { message(action.id).excluded = action.value; return; }
  if (action.op === 'develop') {
    const turn = action.id ? message(action.id) : undefined;
    const at = new Date().toISOString();
    if (turn?.excluded || turn?.cleared) throw badRequest('这轮谈话已被排除或清理，请换一轮。');
    if (action.name !== undefined) {
      const name = action.name.trim();
      if (!turn || !name) throw badRequest('请选择分岔的起点，给新分支取个名字。');
      // 历史分支即使已收起，原来的谈话仍带着它的名称。重用会误接另一条路。
      if (topic.branches.includes(name) || topic.forks?.some(f => f.name === name) ||
          topic.turns.some(t => t.branch === name) || topic.ideas.some(i => i.branch === name)) {
        throw badRequest('这个话题中已经用过这个名字，请给新分支换个名字。');
      }
      topic.branches.push(name);
      (topic.forks ??= []).push({name,turnId:turn.id,at});
    }
    if (topic.purpose === 'collect') {
      topic.purpose = 'plan';
      topic.developed = { at, turnId:turn?.id ?? topic.turns.at(-1)?.id };
    }
    return;
  }
  if (action.op === 'branch') {
    if (!action.name) throw badRequest('请写下分支名称。');
    if (action.remove) {
      if (topic.ideas.some(i => i.branch === action.name && i.state !== 'wrong' && i.state !== 'parked')) {
        checkpoint(topic,'收起分支前');
      }
      topic.branches = topic.branches.filter(b => b !== action.name);
      for (const i of topic.ideas) if (i.branch === action.name && i.state !== 'wrong') i.state = 'parked';
    } else if (!topic.branches.includes(action.name)) topic.branches.push(action.name);
    return;
  }
  if (action.op === 'adopt') {
    const turn = message(action.id);
    if (topic.purpose !== 'plan' && !action.develop) throw badRequest('请先展开构思，再采纳选中的内容。');
    if (turn.excluded || turn.cleared || turn.studioNote || turn.sources.length ||
        topic.ideas.some(i => i.blocked && i.turns.includes(turn.id))) {
      throw badRequest('这轮含私密内容、一次性材料或画布笔记，不能直接采纳。');
    }
    const original = action.speaker === 'author' ? turn.message : turn.answer;
    const start = original?.indexOf(action.body) ?? -1;
    if (start < 0) throw badRequest('选中文字和原来的谈话对不上，请重新选择。');
    if (topic.purpose === 'collect') {
      topic.purpose = 'plan';
      topic.developed = { at:new Date().toISOString(),turnId:turn.id };
    }
    checkpoint(topic, '采纳前');
    const adopted = { start, end:start + action.body.length, at:new Date().toISOString() };
    for (const body of action.bodies) addIdea(topic,turn,{
      kind:action.kind, body, adopted, origin:action.speaker, state:'kept', touched:true,
    });
    return;
  }
  checkpoint(topic, '修改前');
  if (action.op === 'restore') {
    const old = topic.versions.find(v => v.revision === action.version);
    if (!old) throw badRequest('所选版本不存在。');
    const blocked = new Set(topic.ideas.filter(i => i.blocked).map(i => i.id));
    topic.ideas = structuredClone(old.ideas);
    topic.ties = structuredClone(old.ties);
    for (const idea of topic.ideas) {
      if (blocked.has(idea.id)) idea.blocked = true;
      if (idea.branch && !topic.branches.includes(idea.branch)) topic.branches.push(idea.branch);
    }
  } else if (action.op === 'undo') {
    const protectedIds = new Set(topic.ties.filter(t => t.touched || t.batch !== action.id).flatMap(t => [t.from,t.to]));
    topic.ideas = topic.ideas.filter(i => i.batch !== action.id || i.touched || i.state === 'decided' || protectedIds.has(i.id) || !!i.source);
    topic.ties = topic.ties.filter(t => t.batch !== action.id || t.touched);
  } else if (action.op === 'quote') {
    const turn = message(action.id);
    if (!(action.speaker === 'author' ? turn.message : turn.answer)?.includes(action.body)) throw badRequest('只能留下原句中实际出现的文字。');
    const old = topic.ideas.find(i => i.batch === action.id && i.body === action.body && i.origin === action.speaker);
    if (old) { old.touched = true; old.state = 'kept'; }
    else addIdea(topic, turn, { body: action.body, kind: 'quote', origin: action.speaker, state: 'kept', touched: true });
  } else if (action.op === 'change') {
    const idea = item(action.id);
    const { state, body, branch, time, check, blocked, kind } = action;
    if (state === 'decided' && (topic.purpose !== 'plan' || idea.source || idea.kind === 'reading')) throw badRequest('请先把参照改写为自己的可能。');
    if (idea.state === 'decided' && (state === 'wrong' || state === 'parked')) throw badRequest('请先撤回决定。');
    if (idea.state === 'decided' && (state === 'kept' || body || branch !== undefined || time !== undefined)) affected(topic, idea.id);
    if (body && body !== idea.body) {
      if (idea.source) throw badRequest('引用原文不能改写。请另写自己的看法。');
      idea.body = body;
      if (idea.kind === 'quote') idea.kind = 'possibility';
    }
    idea.kind = kind ?? idea.kind;
    idea.state = state ?? idea.state;
    idea.branch = branch ?? idea.branch;
    if (branch && !topic.branches.includes(branch)) topic.branches.push(branch);
    idea.time = time ?? idea.time;
    idea.check = check ?? idea.check;
    if (blocked !== undefined) {
      idea.blocked = blocked;
      for (const version of topic.versions) for (const prev of version.ideas) if (prev.id === idea.id) prev.blocked = blocked;
    }
    if (idea.state === 'decided') for (const tie of topic.ties) {
      if (tie.type !== 'conflict' || (tie.from !== idea.id && tie.to !== idea.id)) continue;
      const other = item(tie.from === idea.id ? tie.to : tie.from);
      if (other.state === 'decided' && other.time === idea.time && (!other.branch || !idea.branch || other.branch === idea.branch)) {
        throw badRequest('同一范围已有相反决定，请先核对时间、分支或撤回旧决定。');
      }
    }
    idea.touched = true;
  } else if (action.op === 'compose') {
    const originals = action.ids.map(item);
    const first = originals[0]!;
    const turns = [...new Set(originals.flatMap(i => i.turns))];
    for (const body of action.bodies) addIdea(topic, message(first.batch), {
      body, turns, kind: 'possibility', origin: 'author', touched: true, parent: first.id, branch: first.branch, state: 'kept',
    });
  } else if (action.op === 'tie') {
    const tie = topic.ties.find(t => t.id === action.id);
    if (!tie) throw badRequest('关系已移除。');
    if (action.remove) topic.ties = topic.ties.filter(t => t.id !== tie.id);
    else { tie.note = action.note ?? tie.note; tie.accepted = true; tie.touched = true; }
  } else if (action.op === 'connect') {
    const { from, to, type, note } = action;
    if (from === to || topic.ties.some(t => t.from === from && t.to === to && t.type === type)) throw badRequest('请选择两个不同且尚未建立此关系的想法。');
    const a = item(from);
    const b = item(to);
    topic.ties.push({ id: randomUUID(), from, to, type, note, branch: a.branch || b.branch, batch: a.batch, accepted: true, touched: true });
  } else if (action.op === 'refresh') {
    const idea = item(action.id);
    if (!idea.source || idea.source.kind !== action.source.kind || idea.source.id !== action.source.id) throw badRequest('来源不一致。');
    idea.source = action.source;
    idea.body = action.source.excerpt;
    idea.touched = true;
    affected(topic, idea.id);
  }
}
