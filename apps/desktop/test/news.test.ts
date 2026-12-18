import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { NewsUrlSchema } from '@inkframe/shared';
import { savedNewsPage } from '../src/news';

afterEach(() => { vi.restoreAllMocks(); });

it('报道契约接受跨站原文，拒绝凭据、端口、IP、本机名和非网页协议', () => {
  for (const url of ['https://news.cctv.com/2026/12/18/ARTIexample.shtml', 'https://www.bjnews.com.cn/detail/123.html',
    'https://www.thepaper.cn/newsDetail_forward_123', 'https://example.com/story?id=5']) {
    expect(NewsUrlSchema.safeParse(url).success).toBe(true);
  }
  for (const url of [null, {}, 'javascript:alert(1)', 'file:///C:/foo', 'https://news.cctv.com/', 'https://news.com/foo#link',
    ...['http://news.cctv.com', 'https://a@news.cctv.com', 'https://cctv.com:8000', 'https://127.1', 'https://[::1]',
      'https://2130706433','https://test.local','https://localhost','https://name.internal','https://name\\@example.com'].map(host => host + '/story')]) {
    expect(NewsUrlSchema.safeParse(url).success).toBe(false);
  }
});

it('主进程仅打开本地服务已保存的对应轮次报道，拒绝渲染进程拼接或改写链接', async () => {
  const session = { port:12345,token:'test' }, topic = randomUUID(), turn = randomUUID();
  const url = 'https://www.bjnews.com.cn/detail/123.html';
  const network = vi.spyOn(globalThis,'fetch').mockImplementation(async () =>
    Response.json({ turns:[{ id:turn,news:{ items:[{ url }] } }] }));
  for (const target of ['file:///secret','javascript:alert(1)','https://a@host.com/x']) {
    expect(await savedNewsPage(session,target,topic,turn)).toBeUndefined();
  }
  expect(await savedNewsPage(session,url,'../other',turn)).toBeUndefined();
  expect(network).not.toHaveBeenCalled();
  expect(await savedNewsPage(session,url,topic,turn)).toBe(url);
  expect(network).toHaveBeenCalledWith('http://127.0.0.1:12345/v1/topics/' + topic,
    expect.objectContaining({ headers:{ 'X-Inkframe-Token':'test' },redirect:'error' }));
  expect(await savedNewsPage(session,url + '?next=another',topic,turn)).toBeUndefined();
  expect(await savedNewsPage(session,url,topic,randomUUID())).toBeUndefined();
  network.mockRejectedValueOnce(new Error('offline'));
  expect(await savedNewsPage(session,url,topic,turn)).toBeUndefined();
});
