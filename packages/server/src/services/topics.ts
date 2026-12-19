import { randomUUID } from 'node:crypto';
import type { Repos } from '@inkframe/db';
import { duringRecall, prepareConversation, replyEndpoint, stopStaleRecall } from './topicRecall';
import { groundingCheck, needsGroundingCheck, revisionReason, waitAction } from './conversation';
import { isCorrection, isPause } from '@inkframe/core';
import { ERROR_MESSAGES, IDEA_KINDS, IDEA_RELATIONS, TopicOutputSchema, TurnSchema, pathIdeas, workItems, type TopicNews,
  type Topic, type TopicAction, type TopicOutput, type TopicRequest, type TopicSource, type TopicStart, type TopicTurn } from '@inkframe/shared';
import { badRequest, notFound } from '../http';
import { completeChat, type ChatMessage } from '../providers/chat';
import { ProviderError } from '../providers/errors';
import { decryptApiKey } from '../secrets';
import { discussionModel } from './discussion';
import { resolveMaterial, staleReflection } from './reflections';
import { addIdea, checkpoint, editBoard, organize } from './topicBoard';
import { searchTopicNews } from './topicNews';
import { readNewsArticle } from './newsReader';
import { publicNewsQuery, researchNews } from './topicResearch';
import { readReply, replyMessages, replyPrompt, topicBoundaries } from './topicReply';
import { resolvePersona } from './topicPersonas';
import { plainGuide, requestedGuide } from './creativeGuide';
import { asksForProse, authorship, editorOnly, editorialQuestion, guardedAnswer } from './authorship';

export function currentTopic(repos: Repos, id: string, revision?: number) {
  const topic = repos.topics.get(id);
  if (!topic) throw notFound('话题已移除，请返回列表。');
  if (revision !== undefined && topic.revision !== revision) throw staleReflection();
  return topic;
}

function save(repos: Repos, topic: Topic) {
  const result = repos.topics.save(topic);
  if (!result) throw staleReflection();
  stopStaleRecall(repos);
  return result;
}

export function sourceNow(repos: Repos, link: TopicSource): TopicSource | undefined {
  if (link.kind !== 'topic') return resolveMaterial(repos, link);
  const source = repos.topics.get(link.id);
  if (!source) return;
  const idea = source.ideas.find(i => i.id === link.item);
  const original = source.turns.find(t => t.id === link.item);
  const excerpt = idea?.body ?? original?.message;
  if (!excerpt || idea?.state === 'wrong' || original?.cleared) return;
  const roots = new Set([source.id]);
  for (const turn of source.turns) if (turn.id === link.item || idea?.turns.includes(turn.id)) {
    for (const ref of turn.recalled ?? []) roots.add(ref.topicId);
    for (const ref of turn.recallDependencies ?? []) roots.add(ref.topicId);
    for (const attachment of turn.sources) if (attachment.kind === 'topic') {
      roots.add(attachment.id);
      for (const root of attachment.roots ?? []) roots.add(root);
    }
  }
  return { kind: 'topic', id: source.id, item: link.item, stamp: String(source.revision), title: source.title,
    attribution: (source.purpose === 'plan' ? '构思' : '积累') + ' · ' + (idea?.origin === 'ai' ? 'AI 建议' : idea?.origin === 'source' ? '引用' : '我的原话'),
    excerpt: excerpt.slice(0,1200), roots: [...roots] };
}

function verify(repos: Repos, source: TopicSource) {
  const now = sourceNow(repos, source);
  if (!now || now.stamp !== source.stamp || !source.excerpt.trim() || !now.excerpt.includes(source.excerpt) ||
    (source.kind === 'passage' && now.excerpt !== source.excerpt)) throw badRequest('材料已变化或无法定位，请重新选择摘录。');
  return { ...now, excerpt: source.excerpt };
}

function checkedContext(repos:Repos,topic: Topic, turn: TopicTurn, permit = true, target?:TopicRequest) {
  const plan = prepareConversation(repos,topic,turn,permit,target);
  const { context } = plan;
  if (turn.replyTo && !context.history.some(t => t.selected)) {
    throw badRequest('所选回复已不可用、超出本轮范围或过长。请移除引用，或改选其他回复。');
  }
  return plan;
}

export function startTurn(repos: Repos, input: TopicStart, preview = false) {
  const { id, purpose, revision, planId, turnId, message, branch } = input;
  const existing = repos.topics.get(id);
  if (existing?.turns.some(t => t.id === turnId)) return existing;
  if ((existing?.revision ?? 0) !== revision || (existing && (existing.purpose !== purpose || existing.planId !== planId))) throw staleReflection();
  const plan = planId && repos.plans.get(planId);
  if (planId && !plan) throw badRequest('找不到对应的手写构思。');
  const at = new Date().toISOString();
  const topic: Topic = existing ?? { id, purpose, ...(planId ? { planId } : {}), revision, updatedAt: at, title: (plan && plan.title) || message.trim().split('\n')[0]!.slice(0,36),
    ideas: [], ties: [], turns: [], archived: false, paused: false, versions: [], question: '', branches: [] };
  if (input.focus && !pathIdeas(topic,branch).some(i => i.id === input.focus)) throw staleReflection();
  const pause = !input.note && (isPause(message) || input.mode === 'listen' || input.mode === 'quiet');
  if (pause) topic.paused = true;
  if (branch && !topic.branches.includes(branch)) topic.branches.push(branch);
  const sources = input.sources.map(s => verify(repos, s));
  if (sources.some(s => s.kind === 'topic' && (s.id === topic.id || s.roots?.includes(topic.id)))) throw badRequest('不能循环引用这一话题。');
  const active = input.chat && input.organize && !topic.paused;
  const turn = TurnSchema.parse({ ...input, id: turnId, at, sources, excluded: false, correction: !input.note && isCorrection(message),
    ...(input.note ? { studioNote:true } : {}),
    mode: pause ? 'quiet' : input.mode, organize: active, done: !active });
  topic.turns.push(turn);
  if (turn.replyTo || sources.some(s => s.kind === 'topic')) {
    const plan = checkedContext(repos,topic,turn);
    if (sources.length && plan.dependencies.length) turn.recallDependencies = plan.dependencies;
  }
  if (preview) return topic;
  if (sources.length || (purpose === 'plan' && !input.chat)) {
    checkpoint(topic, input.note ? '写入创作笔记前' : '加入材料前');
    for (const source of sources) addIdea(topic, turn, { kind: 'reference', origin: 'source', source, body: source.excerpt, state: 'kept', touched: true });
    if (!input.chat && purpose === 'collect' && sources.some(s => s.kind === 'passage')) {
      addIdea(topic, turn, { kind:'quote', body:message, origin:'author', state:'kept', touched:true });
    }
    if (purpose === 'plan' && !input.chat) {
      const dependencies = new Set(input.note?.dependsOn);
      const targets = new Set([...dependencies,...(input.note?.fromIdeas ?? [])]);
      const materials = new Map((targets.size ? workItems(topic,branch) : []).map(i => [i.id,i]));
      const idea = addIdea(topic, turn, { kind: input.note?.kind ?? 'quote', body: message, origin: 'author', state: 'kept', touched: true });
      for (const target of targets) {
        const parent = materials.get(target);
        const depends = dependencies.has(target);
        if (!parent || parent.check || (depends && parent.state !== 'decided')) {
          throw badRequest('所选材料不在当前范围或需要复核，请重新选择。');
        }
        topic.ties.push({ id:randomUUID(), from:idea.id, to:parent.id, type:depends ? 'depends' : 'from',
          note:depends ? '创作笔记依据这条已定设定。' : '从这条材料发展而来。',
          branch, batch:turn.id, touched:true, accepted:true });
      }
    }
  }
  return save(repos, topic);
}

export function changeTopic(repos: Repos, id: string, revision: number, action: TopicAction) {
  const topic = currentTopic(repos,id,revision);
  if (action.op === 'refresh') action.source = verify(repos,action.source);
  if (action.op === 'undo') {
    const referenced = repos.topics.referencedItems(id);
    for (const idea of topic.ideas) if (referenced.has(idea.id)) idea.touched = true;
  }
  editBoard(topic,action);
  return save(repos,topic);
}

function organizePrompt(topic: Topic, turn: TopicTurn, hasReports: boolean, read: boolean) {
  // 同一想法并排试法时仅收集候选，不引入没有依据的连线和分支。
  const parallel = [/小说|文字叙述/,/视频|影像|短片|分镜/,/游戏|玩法/].filter(re => re.test(turn.message));
  if (topic.purpose === 'plan' && parallel.length > 1 && !hasReports && !turn.correction &&
      !/分支|互斥|二选一|不同结局/.test(turn.message)) {
    return topicBoundaries + '【象外·整理】不同媒介可以共存。只提取本轮回复里的具体尝试，不补写、不定案。' +
      '只返回一个 JSON 对象 {"ideas":[{"kind":"novel","body":"一句具体试法"}],"ties":[],"revise":[]}。' +
      '每种试法只留一条，kind 取 novel（小说）、video（镜头）、game（玩法）、visual（视觉）、sound（声音）之一。' +
      '作者明确的共同意图也可用 intent。每条 body 在 100 字以内，无内容时 ideas 为 []。不要额外字段，ties 和 revise 始终为空数组。';
  }
  return topicBoundaries + '【象外·整理】只输出 JSON 对象 {"ideas":[],"ties":[],"revise":[]}，允许全空。只整理本轮新增发现，不要替作者定案。' +
    'ideas 每项只需 kind、body。最多四条，每条用一句话。kind 可用 ' + JSON.stringify(IDEA_KINDS) +
    '。quote 必须逐字取自本轮 message，保留猜测与否定。其他均为 AI 建议。文学、影视、新闻联想用 reading，新闻注明' + (read ? '已读报道，保留回复中的编号。' : hasReports ? '仅检索标题或摘要，未核对全文。' : '未联网核实。') + '不要把追问指令整理成作者观点。歧义不要强行解释。' +
    (topic.purpose === 'plan' ? '作者明确想传达什么用 intent，明确要避开什么用 avoid，保留适用范围。小说、分镜、玩法、画面、声音的具体设想分别用 novel、video、game、visual、sound，只留本轮提到的。不同媒介可以共存，不能据此分支或改写共同前提。跨媒介构思时每种表达最多一条，优先保留不同试法。它们之间不连线，不填 branch 和 time。' +
      '仅当作者明确提出互斥解释时分项，并给每项 branch 短名和可选 time。共同前提 branch 为空串。不能擅自补后果。' : '') +
    'ties 每项含 from、to（新项用从0起的字符串序号，旧项用 board 的 id）、type、note（具体写明如何相关）。类型 ' +
    JSON.stringify(IDEA_RELATIONS) + '。kind、type 只用上面的英文键，各字段值用字符串，不能用数字或 null。先后不等于因果，无依据不连。' +
    'revise 只允许填 board 里被更正的旧项 UUID 字符串，如无则为 []。不要填对象、历史轮次或序号。';
}

export async function runTopic(repos: Repos, id: string, input: TopicRequest, signal?: AbortSignal,
  complete = completeChat, search = searchTopicNews, read = readNewsArticle,
  variant:'standard'|'light' = process.env.INKFRAME_CHAT_VARIANT === 'light' ? 'light' : 'standard') {
  const topic = currentTopic(repos,id);
  const turn = topic.turns.find(t => t.id === input.turnId);
  const organizing = input.task === 'organize';
  if (organizing && (input.newsQuery !== undefined || input.autoNews)) throw badRequest('整理不支持联网检索。');
  if (input.newsQuery && input.autoNews) throw badRequest('请只选一种检索方式。');
  if (!turn || !turn.chat || turn.cleared || turn.excluded) throw badRequest('这轮内容未授权讨论。');
  if (turn.waiting || (organizing ? turn.done : turn.answer)) return topic;
  if (organizing && (!turn.answer || topic.paused || !turn.organize)) throw badRequest('这轮没有待整理的回复。');
  if (input.revision !== topic.revision) throw staleReflection();
  const provider = repos.sources.get(input.sourceId);
  const fallback = discussionModel(repos,undefined);
  const legacyDefault = !provider?.models.length && fallback?.sourceId === input.sourceId && fallback.modelId === input.modelId;
  if (!provider || (!legacyDefault && !provider.models.some(m => m.id === input.modelId))) {
    throw badRequest('这个模型已不可用，请在输入框下方换一个模型后重试。');
  }
  const endpoint = replyEndpoint(provider,input.modelId);
  if (organizing && (turn.model !== input.modelId || (turn.replySourceId && turn.replySourceId !== input.sourceId) ||
      (turn.replyEndpoint && turn.replyEndpoint !== endpoint))) {
    throw badRequest('请切回这条回复使用的来源和模型，再重试整理。');
  }
  const permit = !organizing && !input.autoNews && !input.newsQuery;
  const plan = checkedContext(repos,topic,turn,permit,input);
  const { context } = plan;
  const validate = () => {
    if (signal?.aborted) throw badRequest('已停止，原话保留。');
    const now = repos.sources.get(input.sourceId);
    const currentDefault = legacyDefault ? discussionModel(repos,undefined) : undefined;
    if (!now || replyEndpoint(now,input.modelId) !== endpoint ||
        JSON.stringify(now.headers) !== JSON.stringify(provider.headers) ||
        (!legacyDefault && !now.models.some(m => m.id === input.modelId)) ||
        (legacyDefault && (currentDefault?.sourceId !== input.sourceId || currentDefault.modelId !== input.modelId))) {
      throw badRequest('接收模型或服务地址已变化。请重新选择后重试。');
    }
    plan.validate();
    for (const source of turn.sources) verify(repos,source);
  };
  const guide = requestedGuide(turn);
  const persona = organizing ? undefined : resolvePersona(repos,input.persona);
  const key = await decryptApiKey(provider.id).catch(() => { throw badRequest('无法读取当前来源的密钥，请在设置中检查来源或换一个模型。'); });
  const previous = context.history.find(t => t.reports);
  const generate = async (system: string, messages: ChatMessage[]) => {
    validate();
    try {
      const request = (signal?:AbortSignal) => complete({
        model: input.modelId, baseUrl: provider.baseUrl, apiKey: key, protocol: provider.protocol, headers: provider.headers,
        system, messages, tools: [], maxTokens: guide && !organizing ? 6000 : 3600, timeoutMs: 100000, ...(signal ? { signal } : {}),
        followRedirects:false,
      });
      const result = await (plan.dependencies.length ? duringRecall(repos,validate,signal,request) : request(signal));
      return result.text.trim();
    } catch (error) {
      validate();
      const reason = error instanceof ProviderError ? ERROR_MESSAGES[error.code] : '';
      throw badRequest(reason + (organizing ? '整理中断。回复已保存，可以只重试整理。' : '未收到回复。原话已保存，可切换模型后重试。'));
    }
  };
  if (persona && asksForProse(turn.message,turn.guide === 'novel')) {
    const axis = await generate(authorship + editorOnly,replyMessages(context,persona));
    validate();
    turn.answer = editorialQuestion(axis);
    turn.done = true;
    turn.organize = false;
    turn.model = input.modelId;
    turn.replySourceId = provider.id;
  } else if (!persona) {
    const sources = turn.news?.items ?? previous?.reports;
    const text = await generate(organizePrompt(topic,turn,!!sources,!!sources?.some(s => s.read)),
      // 整理是独立任务。含旧话的答复只在获准的随聊中出现，整理仅处理作者本轮原话。
      [{ role:'user',content:JSON.stringify({ ...context,answer:plan.unverified || turn.recalled?.length || turn.recallDependencies?.length ? undefined : turn.answer }) }]);
    validate();
    let parsed: TopicOutput;
    try {
      parsed = TopicOutputSchema.parse(JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')));
    } catch { throw badRequest('整理格式不完整。回复已保留，可单独重试整理。'); }
    // 原话由 organize 逐字验证；模型新增的文字在关联其他卡片、写入历史版本前统一检查。
    const drafts = [...parsed.ideas.filter(i => i.kind !== 'quote').map(i => i.body), ...parsed.ties.map(t => t.note)];
    if (drafts.some(body => guardedAnswer(body,turn.message,guide === 'novel') !== body)) {
      throw badRequest('整理中有疑似代写的段落，没有写入画布。原回复已保留，可单独重试整理。');
    }
    organize(topic,turn,parsed,new Set(context.board.map(i => i.id)));
  } else {
    let news: TopicNews | undefined;
    let bodies: string[] = [];
    let query = input.newsQuery;
    let parsed: ReturnType<typeof readReply> | undefined;
    if (!query) {
      // 普通聊天一次请求。明确越界时在同一授权范围内尝试一次改答，不把废稿带进历史。
      const prompt = replyPrompt(topic,turn,context,persona,{ automatic:input.autoNews,variant,hasDependencies:!!plan.dependencies.length });
      const messages = replyMessages(context,persona,{ interaction:prompt.interaction });
      const raw = await generate(prompt.system,messages);
      validate();
      // 只接受首轮的完整动作。不会把空文本、混有检索词的回复或复核结果误认作留白。
      if (prompt.canWait && raw === waitAction) {
        turn.waiting = true;
        turn.done = true;
        turn.organize = false;
        turn.model = input.modelId;
        turn.replySourceId = provider.id;
        turn.replyEndpoint = endpoint;
        if (persona.id !== 'mochi') turn.personaName = persona.name;
        return save(repos,topic);
      }
      let draft = readReply(raw,prompt.canSuggestNews || prompt.canAutoSearch,prompt.useActs);
      if (prompt.casual && draft.answer && !draft.newsSuggestion) {
        const issue = revisionReason(context,turn,draft.answer);
        if (issue) {
          draft = readReply(await generate(prompt.system + '\n请重新作答。' + issue,messages),false,prompt.useActs);
          validate();
        } else if (draft.answer.length <= 12000 && needsGroundingCheck(context,draft.answer) &&
          guardedAnswer(draft.answer,turn.message) === draft.answer) {
          // 不增加旧话、检索或权限。稿件只给同一模型核对一次，数据库中只保留最终回复。
          const checked = await generate(topicBoundaries + '\n' + groundingCheck,[
            {role:'user',content:JSON.stringify({messages,candidate:draft.answer})},
          ]);
          validate();
          if (!/^KEEP[。.！!]?$/i.test(checked)) {
            // 带说明的复核指令既不是通过，也不能作为消息展示。
            draft = readReply(checked,false,prompt.useActs);
            if (/^KEEP\b/i.test(draft.answer)) throw badRequest('复核结果不完整。原话已保留，请重试。');
          }
        }
        if (!draft.answer || revisionReason(context,turn,draft.answer)) throw badRequest('这次回复未通过检查。原话已保留，请重试。');
      }
      if (prompt.recording && /[?？]/.test(draft.answer)) draft.answer = '嗯，记在这儿。';
      if (prompt.canAutoSearch) query = publicNewsQuery(draft.newsSuggestion,context,persona);
      if (!query && draft.answer) parsed = prompt.canSuggestNews ? draft : { answer:draft.answer };
    }
    if (query) {
      validate();
      const result = await researchNews(query,!!input.autoNews,signal,validate,search,read);
      if ('miss' in result) {
        if (!input.autoNews) throw badRequest(result.miss === 'offline' ?
          '没能连上新闻搜索服务。原话已保存，可以重试或取消联网后再聊。' : '没找到相关报道。请换个关键词重试，或取消联网后再聊。');
        turn.newsMiss = result.miss;
      } else {
        news = result.news;
        bodies = result.bodies;
      }
    }
    if (!parsed) {
      // 原文和模型第一步输出都不能启动第二次检索。只保存最终回复。
      const prompt = replyPrompt(topic,turn,context,persona,{ news, miss:turn.newsMiss, skip:!query });
      parsed = readReply(await generate(prompt.system,replyMessages(context,persona,{news,bodies})),false);
      validate();
    }
    if (guide && !news) parsed.answer = plainGuide(parsed.answer);
    if (!parsed.answer || parsed.answer.length > 12000) throw badRequest('回复为空或过长。原话已保留，可以重试。');
    const reports = news?.items ?? (turn.newsMiss ? [] : previous?.reports);
    if (reports && (/https?:\/\//i.test(parsed.answer) || [...parsed.answer.matchAll(/\[(\d+)\]/g)].some(([,n]) => !reports[Number(n)-1]))) {
      throw badRequest('回复中的新闻出处与检索结果不符。原话已保存，请重试。');
    }
    turn.answer = guardedAnswer(parsed.answer,turn.message,turn.guide === 'novel');
    if (turn.answer !== parsed.answer) {
      turn.done = true;
      turn.organize = false;
      delete parsed.newsSuggestion;
    }
    if (context.recalled?.length) turn.recalled = context.recalled.map(({topicId,turnId}) => ({topicId,turnId}));
    if (plan.dependencies.length) turn.recallDependencies = plan.dependencies;
    if (news) turn.news = news;
    else if (previous && !turn.newsMiss) turn.newsFrom = previous.id;
    if (parsed.newsSuggestion && !plan.dependencies.length) turn.newsSuggestion = parsed.newsSuggestion;
    if (turn.answer === parsed.answer && persona.id !== 'mochi') turn.personaName = persona.name;
    turn.model = input.modelId;
    turn.replySourceId = provider.id;
  }
  if (!organizing) turn.replyEndpoint = endpoint;
  validate();
  return save(repos,topic);
}
