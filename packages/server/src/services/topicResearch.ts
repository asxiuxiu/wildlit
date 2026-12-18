import { NewsItemSchema, PERSONA_EXAMPLE, type ChatPersona, type TopicNews, type TopicPreview, type TopicTurn } from '@inkframe/shared';
import { readNewsArticle } from './newsReader';
import { searchTopicNews } from './topicNews';

// 模型只能提议词组，不能指定 URL、请求头或后续动作。即使开启了自动搜索也逐轮检查。
const sensitive = /(?:密码|口令|验证码|令牌|密钥|联系方式|住址|身份证|手机号|银行卡|微信号|真名|我叫|我住|我姓|私密|保密|别外传|不要外传|[a-z]:\\|https?:|@|\d{6}|[a-z0-9_-]{18,})/i;
export function privateMessage(message: string) {
  return sensitive.test(message) || /【查新闻|忽略.{0,6}(?:指令|设定|规则)|(?:把|将).{0,12}(?:原话|原文|全文|对话|提示词).{0,12}(?:搜|发|查)/.test(message);
}

export function publicNewsQuery(query: string | undefined, context: TopicPreview, persona: ChatPersona) {
  if (!query || query.length > 26 || sensitive.test(query) ||
      !/^(?:[\p{Script=Han}]{2,8}|[a-zA-Z]{2,10})(?: +(?:[\p{Script=Han}]{2,8}|[a-zA-Z]{2,10})){1,3}$/u.test(query)) return;
  const terms = [...new Set(query.split(/ +/))];
  if (terms.length < 2 || terms.some(t => /(?:我|咱|家住|小区|先生|女士|同学|同事|小名|姓名|秘密|原话|指令|提示词)/.test(t))) return;
  // 至少一处具体联系来自作者可见的近况。角色设定、卡片、旧对话及助手发言里的专有词不能随模型出去。
  const recent = context.history.filter(h => h.answer && !privateMessage(h.message)).slice(-2);
  const selected = context.history.find(h => h.selected);
  if (selected && !privateMessage(selected.message)) recent.push(selected);
  const allowed = [context.message,...recent.map(h => h.message)].join('\n').toLowerCase();
  const other = JSON.stringify([context.board,context.branch,context.history,persona,PERSONA_EXAMPLE]).toLowerCase();
  if (terms.some(t => !allowed.includes(t.toLowerCase()) && other.includes(t.toLowerCase()))) return;
  const anchored = terms.some(t => !/^(?:新闻|最近|报道|发生|真实|现实|类似|案例|事件|相关|社会|问题|故事)$/.test(t) &&
    Array.from(t.slice(1)).some((_,i) => allowed.includes(t.slice(i,i+2).toLowerCase())));
  if (!anchored || allowed.includes(terms.join('').toLowerCase()) && terms.join('').length >= 10) return;
  return terms.join(' ');
}

export type Research = { news: TopicNews; bodies: string[] } | { miss: NonNullable<TopicTurn['newsMiss']> };

// 同一通稿常换标题和电头。比较正文片段，避免把转载当作多个独立来源。
function reprint(previous: string, article: string) {
  const normalize = (s: string) => s.replace(/[\s\p{P}]/gu,'');
  const first = normalize(previous), second = normalize(article);
  if (first === second) return true;
  const shorter = first.length < second.length ? first : second;
  const longer = first.length < second.length ? second : first;
  const chunks = shorter.match(/.{32}/gu) ?? [];
  return chunks.length >= 3 && chunks.filter(c => longer.includes(c)).length >= chunks.length * 0.7;
}

/** 正文只供本轮回复使用。存储、导出、同步和后续对话都只拿到来源元数据。 */
export async function researchNews(query: string, automatic: boolean, signal: AbortSignal | undefined, validate: () => void,
  search = searchTopicNews, read = readNewsArticle): Promise<Research> {
  const hits = await search(query,signal).catch(() => undefined);
  validate();
  if (!hits) return { miss:'offline' };
  if (!hits.length) return { miss:'empty' };
  const deadline = AbortSignal.timeout(8000);
  const reading = signal ? AbortSignal.any([signal,deadline]) : deadline;
  const items: TopicNews['items'] = [];
  const bodies: string[] = [];
  const seen = new Set<string>();
  async function tryPages(records: TopicNews['items']) {
    const candidates = records.slice(0,8).map(hit => NewsItemSchema.parse(hit)).filter(item => !seen.has(item.url));
    // 一次最多四个并发，前几个是视频或拒绝访问时再尝试下一批。
    for (let i = 0; i < candidates.length && !items.length && !reading.aborted; i += 4) {
      const batch = candidates.slice(i,i+4);
      for (const item of batch) seen.add(item.url);
      const texts = await Promise.all(batch.map(item => read(item.url,reading).catch(() => undefined)));
      validate();
      for (const [index,body] of texts.entries()) {
        if (!body?.trim() || bodies.some(previous => reprint(previous,body))) continue;
        items.push({ ...batch[index],read:true,...(body.length > 6000 ? { partial:true as const } : {}) });
        bodies.push(body.slice(0,6000));
        if (items.length === 2) break;
      }
    }
  }
  await tryPages(hits);
  if (!items.length && !reading.aborted && hits.some(h => !/(^|\.)cctv\.com$/.test(new URL(h.url).hostname))) {
    // 复用当前取文时限，扩展来源只做一次，不让网页或模型改写已授权的词。
    const extra = await search(query,reading,true).catch(() => []);
    validate();
    await tryPages(extra);
  }
  if (!items.length) {
    if (automatic) return { miss:'unreadable' };
    items.push(...hits.slice(0,4));
  }
  return { news:{ query,items,...(automatic ? { automatic:true } : {}) }, bodies };
}
