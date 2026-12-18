import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchTopicNews } from '../src/services/topicNews';

afterEach(() => vi.restoreAllMocks());

const base = 'https://news.cctv.com/2026/01/01/ARTI';
function article(title: string, url: string, snippet = '', date = '2026-01-01') {
  return '<li><h3><span lanmu1="' + url + '" lanmu2="unused"><a  id="web_content_0" href="link_p.php">' +
    title + '</a></span></h3><p class="bre"><img src="https://example.invalid/">' + snippet +
    '</p><span class="tim">发布时间：' + date + ' 09:00:00</span></li>';
}

function direct(title: string, url: string, date = '2026-02-01 12:00', snippet = '') {
  return '<li data-from="news" data-url="' + url + '"><a href="' + url + '" title="' + title + '">' +
    '<p class="g-ellipsis3 summary">' + snippet + '</p><span class="info time">' + date + '</span></a></li>';
}

describe('跨站新闻索引', () => {
  it('只发关键词，取不同媒体的直链，按相关性、日期、来源去重并为读正文保留候选',async () => {
    const first = 'https://media-a.cn/2026/11/08/123.html';
    const fetcher = vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response([
      direct('骑手休息区',first + '?utm_campaign=a&amp;from=example','3小时前','&ldquo;休息&rdquo;得更好，<em>骑手</em>笑了。'),
      direct('骑手休息区！','https://media-b.cn/repeat.html'),
      direct('骑手休息日',first),
      direct('骑手休息站','https://media-a.cn/other.html','2026-10-10 10:00'),
      direct('骑手休息了吗','http://media-b.cn/article?id=2','2026-09-30 10:00'),
      direct('骑手送餐','https://media-c.cn/less.html'),
      direct('天气预报','https://media-d.cn/unrelated.html'),
    ].join('')));
    const found = await searchTopicNews('  骑手 休息  ');
    expect(found.map(r => r.url)).toEqual([first,'https://media-b.cn/article?id=2','https://media-a.cn/other.html']);
    expect(found[0]).toEqual({ title:'骑手休息区', date:'2026-11-08', url:first, snippet:'“休息”得更好，骑手笑了。' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [target, options] = fetcher.mock.calls[0];
    expect(String(target)).toBe('https://news.so.com/ns?q=' + encodeURIComponent('骑手') + '+' + encodeURIComponent('休息'));
    expect(options).toEqual({ signal:expect.any(AbortSignal), redirect:'error', credentials:'omit' });
  });

  it('跨站转载的相同导语留作原文读取失败时的备选，优先读其他报道',async () => {
    const same = '当天下午，志愿者在路口为骑手搭建了可以落脚休息的临时站点。';
    vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response([
      direct('骑手休息站开放','https://news-a.cn/a','2026-02-03',same),
      direct('骑手休息站迎客','https://news-b.cn/b','2026-02-02',same.replace('，',',')),
      direct('骑手休息站还有多远','https://news-c.cn/c','2026-02-01','骑手需要跑多远才能找到休息站？'),
    ].join('')));
    expect((await searchTopicNews('骑手 休息')).map(r => r.title)).toEqual(['骑手休息站开放','骑手休息站还有多远','骑手休息站迎客']);
  });

  it('跳过广告、跳转、聚合跟踪链接和非公开地址，标注相对日期并限制候选数',async () => {
    vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-18T17:00:00Z'));
    const invalid = [
      'https://news.so.com/ns?q=休息', 'https://www.360kuai.com/pc/id?sign=123', 'https://www.site.cn/jump?to=abc',
      'https://www.site.cn/story?url=abc', 'https://127.0.0.1/a', 'https://company.local/a', 'https://n:p@www.a.cn/a',
      'javascript:alert(0)', 'file:///tmp/a', 'https://example.org/story#more',
    ];
    const html = [
      direct('休息广告','https://example.org/ad1').replace('data-from="news"','data-from="ad"'),
      direct('休息转跳','https://example.org/a').replace('href="https://example.org/a"','href="https://example.org/b"'),
      direct('休息日期错误','https://example.org/date','2025-02-29 11:00'),
      ...invalid.map((url,n) => direct('休息无效' + n,url,'2026-12-31 07:00')),
      ...Array.from({ length:12 },(_,n) => direct('休息' + n,'https://example.org/' + n,'2小时前')),
    ].join('');
    vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(html));
    const found = await searchTopicNews('休息');
    expect(found).toHaveLength(8);
    expect(found.every((r,n) => r.dateApprox && r.date === '2026-12-18' && r.title === '休息' + n)).toBe(true);
  });
});

describe('跨站检索失败时由央视网补充', () => {
  it('只传指定关键词，按相关性去重，并且只保留可打开的报道链接、日期和纯文本', async () => {
    const url = base + '1.shtml';
    const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('超时')).mockResolvedValueOnce(new Response([
      article('骑手生活', base + '2.shtml'),
      article('骑手 <font color="red">休息</font>', url, '  小区提供&nbsp;休息区，&ldquo;有水喝了&rdquo;。'),
      article('骑手休息！', base + '3.shtml'),
      article('骑手另一篇', url),
      article('骑手休息', 'https://news.cctv.com.evil.test/2026/01/01/ARTI4.shtml'),
      article('骑手休息', base + '5.shtml?redirect=elsewhere'),
      article('骑手休息', base + '6.shtml', '', '2026-02-31'),
      article('天气预报', base + '7.shtml'),
      article('社区服务', base + '8.shtml', '骑手休息。'.repeat(100)),
    ].join('')));
    const results = await searchTopicNews('  骑手 休息  ');
    expect(results.map(i => i.title)).toEqual(['骑手 休息', '社区服务']);
    expect(results[0]).toEqual({ title: '骑手 休息', date: '2026-01-01', url, snippet: '小区提供 休息区，“有水喝了”。' });
    expect(results[1].snippet).toHaveLength(220);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [target, options] = fetcher.mock.calls[1];
    expect(String(target)).toBe('https://search.cctv.com/search.php?qtext=' + encodeURIComponent('骑手') + '+' +
      encodeURIComponent('休息') + '&type=web&page=1&sort=relevance');
    expect(options).toEqual({ signal: expect.any(AbortSignal), redirect: 'error', credentials: 'omit' });
  });

  it('无可用报道时补查新闻视频，跳过剧集和无关结果', async () => {
    const video = { channel: 'CCTV-13新闻频道', all_title: '[朝闻天下]失物招领', uploadtime: '2026-01-01 12:20:00',
      urllink: 'https://tv.cctv.com/2026/01/01/VIDE1.shtml' };
    const list = [null, { ...video, channel: '电视剧', all_title: '失物招领第十集' }, { ...video, all_title: '其他话题' },
      ...Array.from({ length: 6 }, (_, n) => ({ ...video, all_title: video.all_title + n, urllink: video.urllink.replace('1.shtml', n + '.shtml') }))];
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(direct('天气预报','https://example.org/miss')))
      .mockResolvedValueOnce(new Response('<html>没有相关网页</html>'))
      .mockResolvedValueOnce(Response.json({ list }));
    const results = await searchTopicNews('失物招领');
    expect(results.map(r => r.title)).toEqual([0, 1, 2, 3, 4, 5].map(n => video.all_title + n));
    expect(String(fetcher.mock.calls[2][0])).toContain('https://search.cctv.com/ifsearch.php?qtext=');
    expect(fetcher.mock.calls[2][1]).toEqual(fetcher.mock.calls[1][1]);
  });

  it('区分没有匹配、服务异常、解析失败以及超限响应', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(''))
      .mockResolvedValueOnce(new Response('')).mockResolvedValueOnce(Response.json({ list: [] }))
      .mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('')).mockResolvedValueOnce(new Response('')).mockResolvedValueOnce(new Response('<html>'))
      .mockResolvedValueOnce(new Response('字'.repeat(100_000))).mockResolvedValueOnce(new Response('字'.repeat(100_000)));
    await expect(searchTopicNews('没有结果')).resolves.toEqual([]);
    await expect(searchTopicNews('服务不可用')).rejects.toThrow('不可用');
    await expect(searchTopicNews('无法解析')).rejects.toThrow();
    await expect(searchTopicNews('响应过大')).rejects.toThrow('过大');
    expect(fetcher).toHaveBeenCalledTimes(10);
  });

  it('无效输入与预先取消不联网，切换检索站点后仍受总超时和用户取消约束', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
      new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
    await expect(searchTopicNews('两行\n关键词')).rejects.toThrow();
    await expect(searchTopicNews('新闻', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
    const user = new AbortController();
    const canceled = searchTopicNews('新闻', user.signal);
    user.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal);
    fetcher.mockResolvedValueOnce(new Response(''));
    const pending = searchTopicNews('新闻');
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    clock.abort(new Error('检索超时'));
    await expect(pending).rejects.toThrow('检索超时');
    expect(timeout).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledWith(4000);
    expect(timeout).toHaveBeenCalledWith(8000);
  });
});
