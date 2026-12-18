import { EventEmitter } from 'node:events';
import type { LookupAddress } from 'node:dns';
import type { RequestOptions } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readNewsArticle } from '../src/services/newsReader';

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock('node:dns', () => ({ lookup }));
vi.mock('node:https', () => ({ get }));

const url = 'https://news.cctv.com/2026/08/13/ARTI1234.shtml';
const first = '路口的计时牌变红，骑手停好车，取下手套。'.repeat(6);
const last = '他抬头看了一眼路口，配送页面上的数字终于也停下来了。'.repeat(5);
const text = first + '\n' + last;
const html = '<article><p>' + first + '</p><p>' + last + '</p></article>';
const ipv4 = '93.184.216.34', ipv6 = '2606:2800:220:1:248:1893:25c8:1946';
const page = (body = html, statusCode = 200, headers = {}) => Object.assign(Readable.from([Buffer.from(body)]), {
  statusCode, headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
});
const redirect = (location: string) => page('', 302, { location });
let pages: ReturnType<typeof page>[];
let records: string[][];
let connections: (string | LookupAddress[])[] = [];

beforeEach(() => {
  pages = [page()];
  records = [[ipv4, ipv6]];
  connections = [];
  lookup.mockReset().mockImplementation((_host, _opts, cb) =>
    cb(null, records.shift()?.map(address => ({ address, family: isIP(address) })) ?? []));
  get.mockReset().mockImplementation((target: URL, options: RequestOptions, resolve) => {
    const req = new EventEmitter();
    queueMicrotask(() => options.lookup!(target.hostname, { all: true }, (error, addresses) => {
      if (error) req.emit('error', error);
      else { connections.push(addresses); resolve(pages.shift()); }
    }));
    return req;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('公开报道原文', () => {
  it('按段落提取正文，剔除标题、摘要、嵌入脚本、广告和隐藏内容，不跟踪子资源', async () => {
    pages = [page('<head><title>标题</title></head><nav>菜单</nav><article><h1>报道</h1>' +
      '<div class="summary">导语</div><p>“<strong>' + first + '</strong>&rdquo;</p>' +
      '<img src="https://somewhere.com/other"><script>throw Error("不能执行")</script>' +
      '<div hidden>隐藏</div><div style="display: none">隐藏</div><span aria-hidden="true">隐藏</span>' +
      '<div class="ad">广告</div><aside>' + html + '</aside><p>' + last + '</p><p>【编辑：某某】</p></article>' +
      '<footer>' + html.repeat(3) + '</footer>')];
    await expect(readNewsArticle('https://www.chinanews.com/sh/2026/09-14/10695920.shtml')).resolves.toBe('“' + first + '”\n' + last);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][1]).toMatchObject({ agent: false, signal: expect.any(AbortSignal), lookup: expect.any(Function) });
    expect(Object.keys(get.mock.calls[0][1].headers)).toEqual(['Accept', 'Accept-Encoding', 'User-Agent']);
    expect(connections).toEqual([[{ address: ipv4, family: 4 }, { address: ipv6, family: 6 }]]);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('提取央视网静态正文和普通同级段落，不把播放器当正文，限制最大长度', async () => {
    const literal = "<script>\nvar contentdate  = '<p>[!--begin:htmlVideoCode--]video</p><p>" + first + '</p><p>' + last + "</p>'\r\n</script>";
    pages = [page(literal), page(literal), page('<div><p>' + first + '</p><p>' + last.repeat(120) + '</p></div>')];
    records = [[ipv4], [ipv4], [ipv4]];
    await expect(readNewsArticle(url)).resolves.toBe(text);
    await expect(readNewsArticle('https://www.news.cn/abc.html')).resolves.toBeUndefined();
    await expect(readNewsArticle(url)).resolves.toHaveLength(12000);
  });

  it('页面级广告标志不影响正文，正文过短时不能用侧栏内容凑字数', async () => {
    const layout = (main: string) => page('<body class="float_ad_flag"><div class="article-content">' +
      '<div id="artibody">' + main + '</div><div>' + text.repeat(4) + '</div></div></body>');
    pages = [layout('<p>' + first + '</p><p>' + last + '</p>'), layout('<p>只有视频说明。</p>')];
    records = [[ipv4], [ipv4]];
    await expect(readNewsArticle(url)).resolves.toBe(text);
    await expect(readNewsArticle(url)).resolves.toBeUndefined();
  });

  it('跳过登录墙、无正文、仅视频导语、超限、非网页和异常响应', async () => {
    const invalid = [
      page('<article>' + text + '<div>请登录后阅读全文</div></article>'),
      page('<div class="summary">' + html + '</div>'), page('<h1>标题</h1><p>只有摘要。</p>'),
      page(html + 'x'.repeat(1024 * 1024)), page(html, 200, { 'content-type': 'application/pdf' }),
      page(html, 200, { 'content-encoding': 'gzip' }), page(html, 403), page(html, 206),
      page('<div>'.repeat(160) + html),
    ];
    for (const response of invalid) {
      pages = [response];
      records = [[ipv4]];
      await expect(readNewsArticle(url)).resolves.toBeUndefined();
      expect(response.destroyed).toBe(true);
    }
  });

  it('IP 直链、凭据、内网主机、非标准端口与不安全协议不发请求', async () => {
    for (const link of ['http://news.cctv.com/path', 'https://x:y@media.com/page', 'https://127.1/path',
      'https://[::ffff:7f00:1]/path', 'https://media.com:8443/path', 'https://printer.local/path']) {
      await expect(readNewsArticle(link)).resolves.toBeUndefined();
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('拒绝包含任一非公网地址的解析结果，涵盖文档、映射、转换、链路本地及保留网段', async () => {
    for (const blocked of ['0.0.0.0', '127.0.0.2', '169.254.169.254', '192.168.2.2', '10.0.0.5', '172.23.5.3',
      '100.64.0.1', '198.18.0.1', '192.0.2.1', '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1',
      'fe80::1', 'fd01::1', '2001::1', '2001:db8::1', '2002:0a00:0001::', '64:ff9b::a00:1', '3fff::2']) {
      records = [[ipv4, blocked]];
      await expect(readNewsArticle(url)).resolves.toBeUndefined();
    }
    expect(connections).toEqual([]);
  });

  it('每次跳转都检查目标和 DNS，拒绝重绑定、降级和重定向循环', async () => {
    pages = [redirect('/article'), page()];
    records = [[ipv4], [ipv6]];
    await expect(readNewsArticle(url)).resolves.toBe(text);
    expect(get.mock.calls[1][0].href).toBe('https://news.cctv.com/article');
    expect(get.mock.calls[0][1].signal).toBe(get.mock.calls[1][1].signal);
    pages = [redirect('/second'), page()];
    records = [[ipv4], ['10.0.0.1']];
    await expect(readNewsArticle(url)).resolves.toBeUndefined();
    expect(connections).toHaveLength(3);
    pages = [redirect('http://www.news.cn/post'), page()];
    records = [[ipv4], [ipv4]];
    await expect(readNewsArticle(url)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledTimes(5);
    pages = [redirect(url), redirect(url), redirect(url), page()];
    records = [[ipv4], [ipv4], [ipv4], [ipv4]];
    await expect(readNewsArticle(url)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledTimes(8);
  });

  it('超时视为无法阅读，用户中止向上层传播', async () => {
    await expect(readNewsArticle(url, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).not.toHaveBeenCalled();
    const clock = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal);
    const user = new AbortController();
    const stopped = readNewsArticle(url, user.signal);
    user.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    clock.abort();
    await expect(readNewsArticle(url)).resolves.toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
  });
});
