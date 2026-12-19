import { requestedGuide, type Topic, type TopicMemory, type TopicPreview, type TopicTurn } from '@inkframe/shared';

type Excerpt = NonNullable<TopicPreview['recalled']>[number];
type Candidate = Excerpt & { at:string; hits:number; priority:number };

// 只做本地候选排序。相同字串不是意义相通的证据，是否有呼应仍需读原话判断。
function pairs(text:string) {
  const result = new Set<string>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const chars = Array.from(word);
    for (let i=1; i<chars.length; ++i) result.add(chars[i-1]! + chars[i]!);
  }
  return result;
}

// 仅识别明确要求留在本对话的原话。普通的“换个话题”不代表撤回授权。
const localOnly = /(?:别(?!的)|不要|不用|不许|不准|不想|禁止|不允许).{0,18}(?:跨(?:话题|对话|聊天|会话)|(?:别的|其它|其他|别处的)(?:话题|对话|聊天|会话))|(?:只限|只留在|仅限|只在)(?:本|这(?:一|个|次|段)?)(?:话题|对话|聊天|会话)(?:里|中|内)?(?:说|聊|用|提|留|[，。！\s]|$)/;

function unrestricted(t:TopicTurn) {
  return t.mode === 'follow' && !t.only && !t.from && !t.exclude.length && !t.focus && !t.replyTo &&
    !t.guide && !t.branch && !t.studioNote && !t.sources.length && !t.cleared && !t.excluded &&
    !t.correction && !requestedGuide(t) && !localOnly.test(t.message);
}

function available(topic:Topic) {
  return topic.purpose === 'collect' && !topic.paused && !topic.archived;
}

// 回想和手动引用都能形成链。倒着沿来源找一遍，避免 A 想起 B、B 想起 C、C 又想起 A。
function downstream(topics:Topic[], id:string) {
  const children = new Map<string,Set<string>>();
  for (const topic of topics) {
    function add(root:string) {
      if (!children.has(root)) children.set(root, new Set());
      children.get(root)!.add(topic.id);
    }
    for (const t of topic.turns) {
      for (const ref of t.recalled ?? []) add(ref.topicId);
      for (const source of t.sources) if (source.kind === 'topic') {
        add(source.id);
        source.roots?.forEach(add);
      }
    }
  }
  const blocked = new Set([id]);
  for (const key of blocked) for (const child of children.get(key) ?? []) blocked.add(child);
  return blocked;
}

function* eligible(old:Topic, hidden:Set<string>) {
  const withheld = new Set<string>();
  // 恢复到没有该卡的旧版后，也要尊重用户的单条禁止。
  for (const version of old.versions) for (const idea of version.ideas) {
    if (idea.blocked || hidden.has(idea.id)) for (const id of idea.turns) withheld.add(id);
  }
  for (const idea of old.ideas) {
    if (idea.blocked || hidden.has(idea.id) || idea.check || idea.state === 'wrong' || idea.state === 'parked') {
      for (const id of idea.turns) withheld.add(id);
    }
  }
  for (let i=old.turns.length-1; i>=0; --i) {
    const t = old.turns[i]!;
    // 更正没有逐句对应关系。不能把改口前的片段单独取出让它重新变成事实。
    if (!t.branch && (t.correction || localOnly.test(t.message))) break;
    if (t.message.length > 300 || withheld.has(t.id) || t.recalled?.length || !unrestricted(t) ||
        t.news || t.newsFrom || t.newsSuggestion || t.newsMiss || (t.chat && !t.answer)) continue;
    const size = t.message.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    if (size < 6) continue;
    const terms = pairs(t.message);
    if (terms.size < 3) continue; // 连写的应声或笑声即使很长也不单独带回。
    yield { t, size, terms };
  }
}

/** 复查旧回复曾用过的原话是否仍获许可，不受本轮排序、预算、冷却影响。 */
export function recallableTurnIds(source:Topic, memory:TopicMemory):Set<string> {
  const valid = new Set<string>();
  if (available(source) && memory.recall?.includes(source.id)) {
    for (const { t } of eligible(source,new Set(memory.hidden))) valid.add(t.id);
  }
  return valid;
}

/** 只读取本机单独授权的对话。绝不拿卡片内容、模型回复或标题充当用户原话。 */
export function recallCandidates(topics:Topic[], memory:TopicMemory, topic:Topic, turn:TopicTurn, context:TopicPreview):Excerpt[] {
  if (!turn.recall || !turn.chat || !memory.recall?.length || !available(topic) || !unrestricted(turn) ||
      context.branch || context.materials.length) return [];
  const allowed = new Set(memory.recall);
  const at = topic.turns.findIndex(t => t.id === turn.id);
  const before = at < 0 ? topic.turns : topic.turns.slice(0, at);
  // 留两轮时间聊眼前的事。按对话而非来源冷却，授权多个话题时也不会轮流翻旧事。
  if (before.slice(-2).some(t => t.recalled?.length)) return [];
  for (const id of downstream(topics,topic.id)) allowed.delete(id);
  const used = new Set(before.flatMap(t => t.recalled?.map(r => r.turnId) ?? []));
  const hidden = new Set(memory.hidden);
  const current = pairs(turn.message);
  const recent = pairs(context.history.slice(-2).map(h => h.message).join('\n'));
  const seen = new Set([turn.message, ...context.history.map(h => h.message)].map(s => s.trim()));
  const pool:Candidate[] = [];
  for (const old of topics) {
    if (!allowed.has(old.id) || !available(old)) continue;
    const kept = new Set(old.ideas.filter(i => i.state === 'kept' && i.origin === 'author').flatMap(i => i.turns));
    for (const { t, size, terms } of eligible(old,hidden)) {
      if (seen.has(t.message.trim())) continue;
      let hits = 0;
      for (const term of terms) hits += current.has(term) ? 2 : recent.has(term) ? 1 : 0;
      const priority = Number(kept.has(t.id)) + Math.min(size/40, 1) - Number(used.has(t.id));
      pool.push({ topicId:old.id, turnId:t.id, message:t.message, at:t.at, hits, priority });
    }
  }
  // 首句贴近当下，再为字面无交集的经历留一个位置。先分散来源，再补同一段经历的上下文。
  const ordered = pool.sort((a,b) => b.hits-a.hits || b.priority-a.priority || b.at.localeCompare(a.at));
  const result:Excerpt[] = [];
  function add(item:Candidate | undefined) {
    if (!item || result.length === 4 || seen.has(item.message.trim())) return;
    const { topicId,turnId,message } = item;
    result.push({ topicId,turnId,message });
    seen.add(message.trim());
  }
  add(ordered[0]);
  add(ordered.find(c => !c.hits && c.topicId !== ordered[0]?.topicId));
  for (const c of ordered) if (!result.some(r => r.topicId === c.topicId)) add(c);
  for (const c of ordered) add(c);
  return result;
}
