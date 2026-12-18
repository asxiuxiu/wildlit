import { NewsItemSchema, NewsQuerySchema, type NewsItem } from '@inkframe/shared';
import { DomUtils, parseDocument } from 'htmlparser2';
import { z } from 'zod';

type Index = 'web' | 'article' | 'video';
const endpoints = {
  web: 'https://news.so.com/ns', article: 'https://search.cctv.com/search.php', video: 'https://search.cctv.com/ifsearch.php',
};

// 搜索接口固定，网页、模型或作者都不能提供接口地址。只传检索词，不带登录信息。
async function readSearch(index: Index, query: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = new URL(endpoints[index]);
  url.search = new URLSearchParams(index === 'web' ? { q:query } : { qtext:query, type:'web', page:'1', sort:'relevance' }).toString();
  const res = await fetch(url, { signal, redirect:'error', credentials:'omit' });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error('新闻检索服务不可用');
  }
  // 限制解压后的实际长度，不能依赖 Content-Length。
  const reader = res.body.getReader();
  const buffer = Buffer.alloc(256 * 1024);
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return buffer.toString('utf8', 0, size);
    if (size + value.length > buffer.length) {
      await reader.cancel();
      throw new Error('新闻检索响应过大');
    }
    buffer.set(value, size);
    size += value.length;
  }
}

function published(label: string, url: URL) {
  const absolute = /^(\d{4}-\d{2}-\d{2})\b/.exec(label);
  if (absolute) return { date:absolute[1] };
  const relative = /^(\d{1,2})(分钟|小时|天)前$/.exec(label);
  if (!relative && label !== '刚刚') return;
  // 资讯搜索近期结果只有相对时间。优先用原文路径里的年月日，否则标注为北京时间估算。
  const path = /\/(20\d{2})[-_/]?(\d{2})[-_/]?(\d{2})(?!\d)/.exec(url.pathname);
  if (path) return { date:path.slice(1).join('-') };
  const minutes = relative ? Number(relative[1]) * (relative[2] === '天' ? 1440 : relative[2] === '小时' ? 60 : 1) : 0;
  return { date:new Date(Date.now() + (480 - minutes) * 60_000).toISOString().slice(0,10), dateApprox:true };
}

function directLink(raw: string) {
  if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) return;
  const url = new URL(raw);
  url.protocol = 'https:';
  if (/(?:^|\.)(?:so\.com|360kuai\.com|baidu\.com|bing\.com|sogou\.com|search\.cctv\.com)$/.test(url.hostname) ||
    /\/(?:ad|click|redirect|jump|link)(?:\.|\/|$)/i.test(url.pathname)) return;
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:url|target|to|redirect|returnurl|goto|dest|link|next|redirect_uri)$/i.test(key)) return;
    if (/^(?:utm_.*|spm|from|ref|referer|source|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  return url;
}

function articles(html: string, web: boolean): NewsItem[] {
  const items: NewsItem[] = [];
  const rows = DomUtils.getElementsByTagName('li',parseDocument(html));
  for (const row of rows) {
    // 单行内配对标题、原文、摘要和时间。跳过广告、相关搜索与跳转，不加载图片或脚本。
    if (web && row.attribs['data-from'] !== 'news') continue;
    const link = DomUtils.findOne(el => web ? el.name === 'a' && !!el.attribs.title : !!el.attribs.lanmu1,row.children);
    if (!link) continue;
    const raw = web ? row.attribs['data-url'] : link.attribs.lanmu1;
    if (!raw || (web && link.attribs.href !== raw)) continue;
    if (!web && !/^https?:\/\/(?:[a-z0-9-]+\.)*cctv\.com\/\d{4}\/\d\d\/\d\d\/ARTI\w+\.shtml$/.test(raw)) continue;
    const url = directLink(raw);
    if (!url) continue;
    const byClass = (name: string) => {
      const el = DomUtils.findOne(node => node.attribs.class?.split(/\s+/).includes(name),row.children);
      return el ? DomUtils.textContent(el).replace(/\s+/g,' ').trim() : '';
    };
    const label = web ? byClass('time') : DomUtils.textContent(row).split('发布时间：')[1]?.trim();
    const title = (web ? link.attribs.title : DomUtils.textContent(link)).replace(/\s+/g,' ').trim();
    const snippet = byClass(web ? 'summary' : 'bre').slice(0,220);
    const item = NewsItemSchema.safeParse({ title, url:url.href, ...published(label ?? '',url), ...(snippet ? { snippet } : {}) });
    if (item.success) items.push(item.data);
  }
  return items;
}

const video = z.object({ all_title:z.string(), urllink:z.string(), uploadtime:z.string(), channel:z.string() });
function videos(raw: string): NewsItem[] {
  const { list } = z.object({ list:z.array(z.unknown()) }).parse(JSON.parse(raw));
  const items: NewsItem[] = [];
  for (const row of list) {
    const result = video.safeParse(row);
    if (!result.success) continue;
    const { all_title, urllink, uploadtime, channel } = result.data;
    if (!/新闻|财经|央视网报|中文国际/.test(channel) ||
      !/^https:\/\/(?:[a-z0-9-]+\.)*cctv\.com\/\d{4}\/\d\d\/\d\d\/VIDE\w+\.shtml$/.test(urllink)) continue;
    const item = NewsItemSchema.safeParse({ title:DomUtils.textContent(parseDocument(all_title)), url:urllink, date:uploadtime.slice(0,10) });
    if (item.success) items.push(item.data);
  }
  return items;
}

function select(items: NewsItem[], terms: string[]) {
  const matches = (text: string) => terms.filter(t => text.toLowerCase().includes(t)).length;
  const ranked = items.map(item => ({
    item, hits:matches(item.title + ' ' + (item.snippet ?? '')), headline:matches(item.title),
  })).sort((a,b) => b.hits - a.hits || b.headline - a.headline || b.item.date.localeCompare(a.item.date));
  const first: NewsItem[] = [], more: NewsItem[] = [], reserve: NewsItem[] = [];
  const seen = new Set<string>(), hosts = new Set<string>(), leads = new Set<string>();
  for (const { item,hits } of ranked) {
    if (!hits || hits < Math.ceil(ranked[0].hits * 0.55)) break;
    const key = item.title.replace(/^\[[^\]]+\]/,'').replace(/[\s\p{P}]/gu,'');
    if (!key || seen.has(item.url) || seen.has(key)) continue;
    const host = new URL(item.url).hostname.replace(/^(?:www|m)\./,'');
    // 同一篇通稿可能被多家转载。相同开头的结果只作备用，以免两个阅读名额都用在同一篇。
    const lead = item.snippet?.replace(/[\s\p{P}]/gu,'').slice(0,24);
    if (hits < Math.ceil(ranked[0].hits * 0.7)) reserve.push(item);
    else (hosts.has(host) || (lead && leads.has(lead)) ? more : first).push(item);
    if (lead?.length === 24) leads.add(lead);
    hosts.add(host);
    seen.add(item.url);
    seen.add(key);
  }
  // 给正文读取留下备用链接。同等相关时先试不同媒体，避免某一站点不可读导致整轮失败。
  return first.concat(more,reserve).slice(0,8);
}

export async function searchTopicNews(query: string, signal?: AbortSignal, supplement = false): Promise<NewsItem[]> {
  const keywords = NewsQuerySchema.parse(query);
  const words = keywords.toLowerCase();
  const unique = new Set(words.match(/[\p{L}\p{N}]+/gu) ?? []);
  if (!unique.size) return [];
  for (const word of new Intl.Segmenter('zh',{ granularity:'word' }).segment(words)) {
    if (word.isWordLike && word.segment.length > 1) unique.add(word.segment);
  }
  const terms = [...unique];
  const timeout = AbortSignal.timeout(8000);
  const request = signal ? AbortSignal.any([signal,timeout]) : timeout;
  // 跨站索引超时、无匹配，或原文均无法读取时，才用相同关键词查补充来源。
  if (!supplement) {
    try {
      const web = await readSearch('web',keywords,AbortSignal.any([request,AbortSignal.timeout(4000)]));
      request.throwIfAborted();
      const found = select(articles(web,true),terms);
      if (found.length) return found;
    } catch { request.throwIfAborted(); }
  }
  const found = select(articles(await readSearch('article',keywords,request),false),terms);
  if (found.length || supplement) return found;
  return select(videos(await readSearch('video',keywords,request)),terms);
}
