import { lookup, type LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { NewsUrlSchema } from '@inkframe/shared';
import { Parser } from 'htmlparser2';

// 跳过 IANA 特殊用途地址和组播。IPv6 只接受全球单播，排除过渡、协议和文档前缀。
const reserved = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/3', '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20',
]) {
  const [address, bits] = cidr.split('/');
  reserved.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
function isPublic({ address, family }: LookupAddress) {
  if (isIP(address) !== family || address.includes('%')) return false;
  return family === 4 ? !reserved.check(address) : globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
}

// 直接在 HTTPS 套接字的 lookup 回调中检查并交付地址，避免复用连接或二次解析时改变目标。
const publicLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { all: true, order: 'ipv4first' }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(isPublic)) {
      callback(error ?? new Error('非公网地址'), '');
    } else if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

function request(url: URL, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    get(url, { signal, agent: false, lookup: publicLookup,
      headers: { Accept: 'text/html, application/xhtml+xml', 'Accept-Encoding': 'identity', 'User-Agent': 'Inkframe/1.0' },
    }, resolve).once('error', reject);
  });
}

async function readHtml(res: IncomingMessage) {
  const type = res.headers['content-type'] ?? '';
  const encoding = res.headers['content-encoding'];
  if (res.statusCode !== 200 || !/^(text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type) ||
    (encoding && encoding !== 'identity')) return;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > 1024 * 1024) return;
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks);
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type + ' ' + data.toString('latin1', 0, 2048))?.[1];
  return new TextDecoder(charset ?? 'utf-8', { fatal: true }).decode(data);
}

const ignoreTags = /^(?:head|title|script|style|nav|aside|footer|header|h1|form|button|noscript|svg|iframe|template|object|video|audio)$/;
const noise = /(?:^|[\s_-])(?:nav|menu|footer|sidebar|related|recommend|comment|share|advert\w*|ads?|copyright|cprtip|summary|abstract|digest|byline|breadcrumb|caption|author|toolbar)(?:[\s_-]|$)/i;
const articleClass = /article[-_]?(?:content|body|text)|story[-_]?(?:body|content)|news[-_]?text|post[-_]?(?:body|content)|detail[-_]?content|art[-_]?con\b|left_zw|content_area|rich_media_content|TRS_Editor|cententWrap/i;
const boundary = /^(?:p|br|div|section|h[2-6]|li|blockquote)$/;
const gated = /(?:登录|订阅|付费|购买|会员|打开.{0,8}客户端).{0,12}(?:阅读|查看|解锁|全文)|(?:阅读全文|查看全文).{0,8}(?:登录|订阅|付费|会员)|(?:sign in|subscribe|log in) to (?:read|continue)|请完成.{0,6}验证/i;
const metadata = /^(?:\[!--|【?(?:编辑|责任编辑|来源|原标题|主编|策划|领衔记者|文字记者|统筹|海报制作|转自|特别声明)[：:]|本文属于|海量资讯|相关阅读|返回首页|加载中|关注$|https?:\/\/)/;

type Section = { chunks: string[]; explicit: boolean; wrapper?: boolean };
type Frame = { ignore?: boolean; section?: Section; paragraphs?: Section };

/** 只提取正文区，未标注时只合并同一父元素下的段落，避免把整页栏目拼成报道。 */
function extract(html: string, host: string) {
  if (/(^|\.)cctv\.com$/.test(host)) {
    // 部分央视网页面将正文 HTML 内嵌为单行字符串。只解析这段静态数据，不加载播放器或执行脚本。
    const literal = /\bvar contentdate\s*=\s*'([^\r\n]+)'[ \t]*;?[ \t]*\r?$/m.exec(html)?.[1];
    if (literal) html = '<article>' + literal.replace(/\\(['"\/])/g, '$1') + '</article>';
  }
  const stack: Frame[] = [{}];
  const sections: Section[] = [];
  function create(explicit: boolean) {
    const section: Section = { chunks: [], explicit };
    sections.push(section);
    return section;
  }
  let elements = 0;
  new Parser({
    onopentag(name, attrs) {
      if (++elements > 40000 || stack.length > 150) throw new Error('页面结构过大');
      const parent = stack.at(-1)!;
      const label = [attrs.id, attrs.class, attrs.role].join(' ');
      if (parent.ignore || ignoreTags.test(name) || 'hidden' in attrs || attrs['aria-hidden'] === 'true' ||
        /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style ?? '') ||
        (name !== 'html' && name !== 'body' && noise.test(label))) {
        stack.push({ ignore: true });
        return;
      }
      let section = parent.section;
      // 有些站将推荐栏与正文包在同一个 article-content 中，只取更具体的正文节点。
      if (attrs.itemprop === 'articleBody' || attrs.id === 'artibody' || /\bpost_body\b/.test(label)) {
        if (section) section.wrapper = true;
        section = create(true);
      } else if (!section && (name === 'article' || articleClass.test(label))) section = create(true);
      if (!section && name === 'p') section = parent.paragraphs ??= create(false);
      if (boundary.test(name)) section?.chunks.push('\n');
      stack.push({ section });
    },
    ontext(text) { stack.at(-1)!.section?.chunks.push(text); },
    onclosetag(name) {
      const frame = stack.pop();
      if (boundary.test(name)) frame?.section?.chunks.push('\n');
    },
  }).end(html);
  let best = '', score = 0;
  for (const { chunks, explicit, wrapper } of sections) {
    if (wrapper) continue;
    const lines = new Set(chunks.join('').split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s && !metadata.test(s)));
    const body = [...lines].join('\n');
    if (body.length < 160 || (body.length < 320 && [...lines].filter(line => line.length > 30).length < 2) || gated.test(body) ||
      (body.match(/[。！？!?.]/g)?.length ?? 0) < 2) continue;
    const rank = Math.min(12000, body.length) + (explicit ? 12000 : 0);
    if (rank > score) { score = rank; best = body; }
  }
  return best.slice(0, 12000) || undefined;
}

/** 无需登录、可直接读取的公开报道。失败时交给调用方尝试其他来源，作者主动取消则立即中止。 */
export async function readNewsArticle(url: string, signal?: AbortSignal): Promise<string | undefined> {
  const timeout = AbortSignal.timeout(5000);
  const guard = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    for (let hop = 0; hop <= 2; hop++) {
      guard.throwIfAborted();
      if (!NewsUrlSchema.safeParse(url).success) return;
      const target = new URL(url);
      const res = await request(target, guard);
      try {
        if ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
          url = new URL(res.headers.location, target).href;
          continue;
        }
        const html = await readHtml(res);
        guard.throwIfAborted();
        return html ? extract(html, target.hostname) : undefined;
      } finally {
        res.destroy();
      }
    }
  } catch {
    signal?.throwIfAborted();
  }
}
