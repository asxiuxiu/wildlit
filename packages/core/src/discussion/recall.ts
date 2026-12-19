import { hasRecallScope, recallAllowed, requestedGuide, unverifiedRecallTurns, type Topic, type TopicMemory, type TopicPreview, type TopicTurn } from '@inkframe/shared';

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

// 先看本人这次说了什么。引用角色的告别或拒绝仍可以讨论，不能当成用户改了设置。
const quotation = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|‘[^’]*’/gu;
const refuseMemory = /(?:不用|别(?!的)|不要|不许|不想|不准|禁止|不必|停止|先不|不要再).{0,10}(?:以前|之前|记忆|回想|往事|过去|旧事|旧话|过去的事|记住|上次|跨话题|其他话题|别的话题)|忘掉|忘了我|就聊现在|只(?:限|在)(?:本|这[个次段]?)(?:话题|聊天|对话)/;
const temporary = /(?:这|本)(?:一?轮|一?次|一?回|一句|一条)[^。！？\n]{0,8}(?:不|别|先|只)/;
const decline = /(?:别(?!的)|不要|不必|不用|不想|不许|不准|不再|先不|无需|停止|放弃|用不着)[^，。！？\n]{0,10}(?:翻|查|搜|找|提起|再提|回忆|回看|回想|追溯|检索)|不(?:翻|查|搜|找|回忆|回想|检索)了|(?:翻|查|搜|找|回忆|回想|检索)(?:了|一下)?(?:就)?算了/;
const closing = /(?:^|[，。！？,.!?\s])(?:那|好[的吧]?|今天|这次|现在|咱们|我们|暂时|先|就|聊|说|谈){0,6}(?:到(?:这里|这儿|这|此)(?:为止)?|先这样|不(?:说|聊)了|打住|再见|回头聊|拜拜|晚安)[啊啦了吧哦哈呀~～。！!…\s]*$/;
const duration = /[零〇一二三四五六七八九十两百半\d]{1,8}(?:点|时|分|秒|天|日|月|年|:|：)[^。！？\n]{0,30}(?:多久|多长时间|多少(?:个?小时|分钟|秒|天)|几(?:个?小时|分钟|天))/;
const past = /以前|之前|上次|上回|先前|原先|当时|那次|往事|旧事|旧话|过去|回想|回忆|说过|聊过|提过|记过|聊天记录|对话记录|其他话题/;
const request = /你(?:还)?记得|你记不记得|(?:请|帮我|麻烦|能不能|能否|你能|可以|允许)[^。！？\n]{0,20}(?:找|查|翻|搜|回想|回忆|检索|再提|提起|聊聊)|^(?:找找|查查|翻翻|搜搜|检索|回想一下)/;
const pastQuestion = /(?:说过|聊过|提过|说的|聊的|提到|记下)[^。！？\n]{0,18}(?:什么|哪个|哪儿|哪里|谁|吗)[^。！？\n]{0,12}[？?]/;

// 本话题内的原话仍供作者查看。跨话题复查和建索引时都要执行同一条限制。
const localOnly = /(?:别(?!的)|不要|不用|不许|不准|不想|禁止|不允许).{0,18}(?:跨(?:话题|对话|聊天|会话)|(?:别的|其它|其他|别处的)(?:话题|对话|聊天|会话)|(?:别处|别的地方|其他地方|其它地方).{0,6}(?:说|提|聊|讲|用|转述|发))|(?:只限|只留在|仅限|只在)(?:本|这(?:一|个|次|段)?)(?:话题|对话|聊天|会话)(?:里|中|内)?(?:说|聊|用|提|留|[，。！\s]|$)/;
const offRecord = /(?:别|不要|不必|不用|不许|不准|禁止|请勿)(?:再|帮我|给我)?(?:(?:把|将)(?:我|刚才|刚刚|前面|说的|上|那|这|一|句|段|话|条){1,14})?(?:记(?:下来|住|下|入|进|到|在)|记录|记(?=[了啦哦吧啊呀哈，。！、\s]|$)|(?:存|放|加)(?:入|进|到)(?:长期)?记忆)/;

function restriction(direct:string) {
  if (localOnly.test(direct)) {
    // 暂停从别处找，和禁止把此处的话带到别处是两个方向。
    if (temporary.test(direct) && /跨(?:话题|对话|聊天|会话)(?:联想|回想|搜索|检索|查找|翻找)/.test(direct)) return 'current';
    return 'topic';
  }
  if (!offRecord.test(direct)) return;
  if (/(?:这|那|上|前面|刚才)一?段/.test(direct)) return 'topic';
  // 单独追加一句指示时，保护紧邻的上一轮。与内容同发时只排除这条发言。
  const rest = direct.replace(offRecord,'')
    .replace(/(?:拜托|麻烦|请|你|刚才|刚刚|前面|最后|我说的|上|那|这|一|句|话|条|件事|了|啦|哦|吧|啊|呀|哈)|[\s\p{P}]/gu,'');
  return !rest || /(?:刚才|上|前面)一?句/.test(direct) ? 'previous' : 'current';
}

/** “不要再提以前”延续到明确重开。收尾和仅本轮拒绝不沿用，任何指示都不能修改本机授权。 */
export function recallIntent(message:string, when:'turn'|'history' = 'turn'):'skip'|'lookup'|'auto' {
  const direct = message.replace(quotation,' ').trim();
  if (restriction(direct)) return when === 'turn' ? 'skip' : 'auto';
  if (refuseMemory.test(direct)) return when === 'history' && temporary.test(direct) ? 'auto' : 'skip';
  if (decline.test(direct) || closing.test(direct) || duration.test(direct)) return when === 'history' ? 'auto' : 'skip';
  return past.test(direct) && (request.test(direct) || pastQuestion.test(direct)) ? 'lookup' : 'auto';
}

// 只凭代词、语气或时态相同不能把两件事连起来。保留原话，不将搜索线索发给模型。
const common = /[的了着过吗呢吧呀啊]|^(?:我们|你们|他们|今天|昨天|以前|之前|上次|这次|刚才|当时|现在|时候|那个|这个|什么|怎么|就是|但是|所以|觉得|好像|我把|我想|我说|我也|我在|我还|我会|我去|我得|有人|可以|自己|一下|还是|不是|一个|一件|一样)$/;

/** 本机索引与精排共用同一套词项。两种动作同时出现，才为字面不同的原话提供一条关系线索。 */
export function recallTerms(text:string):Set<string> {
  return searchTerms(text,pairs(text));
}

function searchTerms(text:string, terms:Set<string>) {
  for (const term of terms) if (common.test(term)) terms.delete(term);
  if (/(?:提醒|提示音|铃声|一响|闹钟|通知|红点|弹窗|来电|消息|催促)/.test(text) &&
      /(?:立刻|马上|立即|赶紧|连忙|第一时间|立马|随时|有空|抽空|得空|(?:等|想|等到)[^。！？\n]{1,12}再)/.test(text)) {
    terms.add('@响应时机');
  }
  if (/(?:喊我|叫我|称我|称呼我|把我当|算我|把我算)/.test(text) &&
      /(?:我[^。！？\n]{0,8}(?:喜欢|高兴|开心|觉得|算是|也算|成了)|自己人|一份子)/.test(text)) {
    terms.add('@被人称呼与感受');
  }
  return terms;
}

function unrestricted(t:TopicTurn) {
  return t.mode === 'follow' && !t.only && !t.from && !t.exclude.length && !t.focus && !t.replyTo &&
    !t.guide && !t.branch && !t.studioNote && !t.sources.length && !t.cleared && !t.excluded &&
    !t.correction && !requestedGuide(t);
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
      for (const ref of t.recallDependencies ?? []) add(ref.topicId);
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
  const withheld = unverifiedRecallTurns(old.turns);
  // 恢复到没有该卡的旧版后，也要尊重用户的单条禁止。
  for (const version of old.versions) for (const idea of version.ideas) {
    if (idea.blocked || hidden.has(idea.id)) for (const id of idea.turns) withheld.add(id);
  }
  for (const idea of old.ideas) {
    if (idea.blocked || hidden.has(idea.id) || idea.check || idea.state === 'wrong' || idea.state === 'parked') {
      for (const id of idea.turns) withheld.add(id);
    }
  }
  let protectPrevious = false;
  for (let i=old.turns.length-1; i>=0; --i) {
    const t = old.turns[i]!;
    if (t.branch) continue;
    const limit = restriction(t.message.replace(quotation,' ').trim());
    // 更正没有逐句对应关系。不能把改口前的片段单独取出让它重新变成事实。
    if (t.correction || limit === 'topic') break;
    if (limit === 'previous') { protectPrevious = true; continue; }
    if (limit || protectPrevious) { protectPrevious = false; continue; }
    if (t.message.length > 300 || withheld.has(t.id) || t.recalled?.length || t.recallDependencies?.length || !unrestricted(t) ||
        t.news || t.newsFrom || t.newsSuggestion || t.newsMiss || (t.chat && !t.answer)) continue;
    const size = t.message.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    if (size < 6) continue;
    const terms = pairs(t.message);
    if (terms.size < 3) continue; // 连写的应声或笑声即使很长也不单独带回。
    yield { t, size, terms };
  }
}

/** 不从标题、卡片、助手回复或带有旧话依赖的轮次建索引。 */
export function* recallEntries(source:Topic, hidden:Set<string>) {
  if (!available(source)) return;
  for (const { t,terms } of eligible(source,hidden)) yield { t,terms:searchTerms(t.message,terms) };
}

/** 复查旧回复曾用过的原话是否仍获许可，不受本轮排序、预算、冷却影响。 */
export function recallableTurnIds(source:Topic, memory:TopicMemory):Set<string> {
  const valid = new Set<string>();
  if (available(source) && recallAllowed(memory,source.id)) {
    for (const { t } of eligible(source,new Set(memory.hidden))) valid.add(t.id);
  }
  return valid;
}

function relevance(terms:Set<string>, current:Set<string>, recent:Set<string>, lookup:boolean) {
  let direct = 0, background = 0;
  for (const term of terms) {
    if (current.has(term)) direct += term.startsWith('@') ? 3 : 1;
    else if (recent.has(term) && !term.startsWith('@')) background++;
  }
  // 近文能消解“它叫什么”这样的指代，但不能凭上轮的相似之处打断已经换了方向的聊天。
  if (!direct && !lookup) return 0;
  if (direct + background < 2) return 0;
  return 2*direct + Math.min(background,6);
}

function compact(text:string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
}

function strongest(ordered:Candidate[], seen:Set<string>) {
  const result:Excerpt[] = [];
  const used = new Set<string>();
  const known = new Set([...seen].map(compact));
  for (const { topicId,turnId,message } of ordered) {
    if (used.has(topicId) || known.has(compact(message))) continue;
    result.push({ topicId,turnId,message });
    if (result.length === 2) break;
    used.add(topicId);
    known.add(compact(message));
  }
  return result;
}

/** 只读取本机单独授权的对话。baseline 仅供离线回放旧排序，不能跳过本轮拒绝、权限或来源检查。 */
export function recallCandidates(topics:Topic[], memory:TopicMemory, topic:Topic, turn:TopicTurn, context:TopicPreview,
    ranking:'selective'|'baseline' = 'selective'):Excerpt[] {
  if (!turn.recall || !turn.chat || !hasRecallScope(memory) || !available(topic) || !unrestricted(turn) ||
      (memory.recallAll && !recallAllowed(memory,topic.id)) ||
      context.branch || context.materials.length) return [];
  const intent = recallIntent(turn.message);
  if (intent === 'skip') return [];
  const baseline = ranking === 'baseline';
  const allowed = new Set(memory.recallAll ? topics.map(t=>t.id) : memory.recall);
  if (memory.recallAll) for (const id of memory.recallExcluded ?? []) allowed.delete(id);
  const at = topic.turns.findIndex(t => t.id === turn.id);
  const before = at < 0 ? topic.turns : topic.turns.slice(0, at);
  // 留两轮时间聊眼前的事。按对话而非来源冷却，授权多个话题时也不会轮流翻旧事。
  if (before.slice(-2).some(t => t.recalled?.length)) return [];
  for (const id of downstream(topics,topic.id)) allowed.delete(id);
  const used = new Set(before.flatMap(t => t.recalled?.map(r => r.turnId) ?? []));
  const hidden = new Set(memory.hidden);
  const tokenize = baseline ? pairs : recallTerms;
  const current = tokenize(turn.message);
  const recent = tokenize(context.history.slice(-2).map(h => h.message).join('\n'));
  const seen = new Set([turn.message, ...context.history.map(h => h.message)].map(s => s.trim()));
  const pool:Candidate[] = [];
  for (const old of topics) {
    if (!allowed.has(old.id) || !available(old)) continue;
    const kept = new Set(old.ideas.filter(i => i.state === 'kept' && i.origin === 'author').flatMap(i => i.turns));
    for (const { t, size, terms } of eligible(old,hidden)) {
      if (seen.has(t.message.trim())) continue;
      let hits = 0;
      if (baseline) {
        for (const term of terms) hits += current.has(term) ? 2 : recent.has(term) ? 1 : 0;
      } else {
        hits = relevance(searchTerms(t.message,terms),current,recent,intent === 'lookup');
        if (!hits) continue;
      }
      const priority = Number(kept.has(t.id)) + Math.min(size/40, 1) - Number(used.has(t.id));
      pool.push({ topicId:old.id, turnId:t.id, message:t.message, at:t.at, hits, priority });
    }
  }
  if (!baseline) return strongest(pool.sort((a,b) => b.hits-a.hits || b.at.localeCompare(a.at) || b.priority-a.priority),seen);
  // 保留原版对照。首句贴近当下，再为字面无交集的经历留一个位置。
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
