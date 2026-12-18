import type { Repos } from '@inkframe/db';
import { isCorrection, isPause, topicContext } from '@inkframe/core';
import { ERROR_MESSAGES, IDEA_KINDS, IDEA_RELATIONS, TopicOutputSchema, TurnSchema, type TopicNews,
  type Topic, type TopicAction, type TopicRequest, type TopicSource, type TopicStart, type TopicTurn } from '@inkframe/shared';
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

export function currentTopic(repos: Repos, id: string, revision?: number) {
  const topic = repos.topics.get(id);
  if (!topic) throw notFound('话题已移除，请返回列表。');
  if (revision !== undefined && topic.revision !== revision) throw staleReflection();
  return topic;
}

function save(repos: Repos, topic: Topic) {
  const result = repos.topics.save(topic);
  if (!result) throw staleReflection();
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

function checkedContext(topic: Topic, turn: TopicTurn) {
  const context = topicContext(topic,turn);
  if (turn.replyTo && !context.history.some(t => t.selected)) {
    throw badRequest('所选回复已不可用、超出本轮范围或过长。请移除引用，或改选其他回复。');
  }
  return context;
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
  if (input.focus && !topic.ideas.some(i => i.id === input.focus && (!i.branch || i.branch === branch))) throw staleReflection();
  const pause = isPause(message) || input.mode === 'listen' || input.mode === 'quiet';
  if (pause) topic.paused = true;
  if (branch && !topic.branches.includes(branch)) topic.branches.push(branch);
  const sources = input.sources.map(s => verify(repos, s));
  if (sources.some(s => s.kind === 'topic' && (s.id === topic.id || s.roots?.includes(topic.id)))) throw badRequest('不能循环引用这一话题。');
  const active = input.chat && input.organize && !topic.paused;
  const turn = TurnSchema.parse({ ...input, id: turnId, at, sources, excluded: false, correction: isCorrection(message),
    mode: pause ? 'quiet' : input.mode, organize: active, done: !active });
  topic.turns.push(turn);
  if (turn.replyTo) checkedContext(topic,turn);
  if (preview) return topic;
  if (sources.length || (purpose === 'plan' && !input.chat)) {
    checkpoint(topic, '加入材料前');
    for (const source of sources) addIdea(topic, turn, { kind: 'reference', origin: 'source', source, body: source.excerpt, state: 'kept', touched: true });
    if (purpose === 'plan' && !input.chat) addIdea(topic, turn, { kind: 'quote', body: message, origin: 'author', state: 'kept', touched: true });
  }
  return save(repos, topic);
}

export function changeTopic(repos: Repos, id: string, revision: number, action: TopicAction) {
  const topic = currentTopic(repos,id,revision);
  if (action.op === 'refresh') action.source = verify(repos,action.source);
  if (action.op === 'undo') {
    const referenced = new Set(repos.topics.list().flatMap(t => t.turns.flatMap(r => r.sources.flatMap(s => s.kind === 'topic' && s.id === id ? [s.item] : []))));
    for (const idea of topic.ideas) if (referenced.has(idea.id)) idea.touched = true;
  }
  editBoard(topic,action);
  return save(repos,topic);
}

function organizePrompt(topic: Topic, hasReports: boolean, read: boolean) {
  return topicBoundaries + '【墨构·整理】只输出 JSON 对象 {"ideas":[],"ties":[],"revise":[]}，允许全空。只整理本轮新增发现，不要替作者定案。' +
    'ideas 每项含 kind、body。最多四条。kind 可用 ' + JSON.stringify(IDEA_KINDS) +
    '。quote 必须逐字取自本轮 message，保留猜测与否定。其他均为 AI 建议。文学、影视、新闻联想用 reading，新闻注明' + (read ? '已读报道，保留回复中的编号。' : hasReports ? '仅检索标题或摘要，未核对全文。' : '未联网核实。') + '不要把追问指令整理成作者观点。歧义不要强行解释。' +
    (topic.purpose === 'plan' ? '作者明确提出互斥解释时分项，并给每项 branch 短名和可选 time。共同前提 branch 为空串。不能擅自补后果。' : '') +
    'ties 每项含 from、to（新项用从0起的字符串序号，旧项用 board 的 id）、type、note（具体写明如何相关）。类型 ' +
    JSON.stringify(IDEA_RELATIONS) + '。kind、type 只用上面的英文键，各字段值用字符串，不能用数字或 null。先后不等于因果，无依据不连。' +
    'revise 只允许填 board 里被更正的旧项 UUID 字符串，如无则为 []。不要填对象、历史轮次或序号。';
}

export async function runTopic(repos: Repos, id: string, input: TopicRequest, signal?: AbortSignal,
  complete = completeChat, search = searchTopicNews, read = readNewsArticle) {
  const topic = currentTopic(repos,id);
  const turn = topic.turns.find(t => t.id === input.turnId);
  const organizing = input.task === 'organize';
  if (organizing && (input.newsQuery !== undefined || input.autoNews)) throw badRequest('整理不支持联网检索。');
  if (input.newsQuery && input.autoNews) throw badRequest('请只选一种检索方式。');
  if (!turn || !turn.chat || turn.cleared || turn.excluded) throw badRequest('这轮内容未授权讨论。');
  if (organizing ? turn.done : turn.answer) return topic;
  if (organizing && (!turn.answer || topic.paused || !turn.organize)) throw badRequest('这轮没有待整理的回复。');
  if (input.revision !== topic.revision) throw staleReflection();
  const provider = repos.sources.get(input.sourceId);
  const fallback = discussionModel(repos,undefined);
  const legacyDefault = !provider?.models.length && fallback?.sourceId === input.sourceId && fallback.modelId === input.modelId;
  if (!provider || (!legacyDefault && !provider.models.some(m => m.id === input.modelId))) {
    throw badRequest('这个模型已不可用，请在输入框下方换一个模型后重试。');
  }
  if (organizing && (turn.model !== input.modelId || (turn.replySourceId && turn.replySourceId !== input.sourceId))) {
    throw badRequest('请切回这条回复使用的来源和模型，再重试整理。');
  }
  const validate = () => {
    if (signal?.aborted) throw badRequest('已停止，原话保留。');
    currentTopic(repos,id,input.revision);
    for (const source of turn.sources) verify(repos,source);
  };
  const context = checkedContext(topic,turn);
  const persona = organizing ? undefined : resolvePersona(repos,input.persona);
  const key = await decryptApiKey(provider.id).catch(() => { throw badRequest('无法读取当前来源的密钥，请在设置中检查来源或换一个模型。'); });
  validate();
  const previous = context.history.find(t => t.reports);
  const generate = async (system: string, messages: ChatMessage[]) => {
    try {
      const result = await complete({
        model: input.modelId, baseUrl: provider.baseUrl, apiKey: key, protocol: provider.protocol, headers: provider.headers,
        system, messages, tools: [], maxTokens: 3600, timeoutMs: 100000, ...(signal ? { signal } : {}),
      });
      return result.text.trim();
    } catch (error) {
      validate();
      const reason = error instanceof ProviderError ? ERROR_MESSAGES[error.code] : '';
      throw badRequest(reason + (organizing ? '整理中断。回复已保存，可以只重试整理。' : '未收到回复。原话已保存，可切换模型后重试。'));
    }
  };
  if (!persona) {
    const sources = turn.news?.items ?? previous?.reports;
    const text = await generate(organizePrompt(topic,!!sources,!!sources?.some(s => s.read)),
      [{ role:'user',content:JSON.stringify({ ...context,answer:turn.answer }) }]);
    validate();
    try {
      const parsed = TopicOutputSchema.parse(JSON.parse(text.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')));
      organize(topic,turn,parsed,new Set(context.board.map(i => i.id)));
    } catch { throw badRequest('整理格式不完整。回复已保留，可单独重试整理。'); }
  } else {
    let news: TopicNews | undefined;
    let bodies: string[] = [];
    let query = input.newsQuery;
    let parsed: ReturnType<typeof readReply> | undefined;
    if (!query) {
      // 正常聊天只调用一次模型。只有当本轮允许且模型提出可用的公共词组时才检索。
      const prompt = replyPrompt(topic,turn,context,persona,{ automatic:input.autoNews });
      const draft = readReply(await generate(prompt.system,replyMessages(context,persona)),prompt.canSuggestNews || prompt.canAutoSearch);
      validate();
      if (prompt.canAutoSearch) query = publicNewsQuery(draft.newsSuggestion,context,persona);
      if (!query && draft.answer) parsed = prompt.canSuggestNews ? draft : { answer:draft.answer };
    }
    if (query) {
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
      parsed = readReply(await generate(prompt.system,replyMessages(context,persona,news,bodies)),false);
      validate();
    }
    if (!parsed.answer || parsed.answer.length > 12000) throw badRequest('回复为空或过长。原话已保留，可以重试。');
    const reports = news?.items ?? (turn.newsMiss ? [] : previous?.reports);
    if (reports && (/https?:\/\//i.test(parsed.answer) || [...parsed.answer.matchAll(/\[(\d+)\]/g)].some(([,n]) => !reports[Number(n)-1]))) {
      throw badRequest('回复中的新闻出处与检索结果不符。原话已保存，请重试。');
    }
    turn.answer = parsed.answer;
    if (news) turn.news = news;
    else if (previous && !turn.newsMiss) turn.newsFrom = previous.id;
    if (parsed.newsSuggestion) turn.newsSuggestion = parsed.newsSuggestion;
    if (persona && persona.id !== 'mochi') turn.personaName = persona.name;
    turn.model = input.modelId;
    turn.replySourceId = provider.id;
  }
  return save(repos,topic);
}
