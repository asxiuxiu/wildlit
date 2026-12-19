import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Topic, TopicRequest } from '@inkframe/shared';
import { noHorizontalOverflow, prepareAnalyzed, shots, size } from './helpers';

test('新闻联想只在发送时查询，失败可改词重试或取消联网，来源可以核对', async () => {
  const { app, win, model } = await prepareAnalyzed('studio-news');
  const button = (name: string) => win.getByRole('button',{ name,exact:true });
  const input = win.getByLabel('写下想法');
  const keywords = win.getByRole('textbox',{ name:'新闻关键词' });
  const turns = win.getByTestId('studio-turn');
  const requests: TopicRequest[] = [];
  let source: { url:string; topicId:string; turnId:string } | undefined;
  try {
    // 服务仍走本地假模型，检索结果在此模拟，不访问外网或打开系统浏览器。
    await win.route('**/v1/topics/*/model',async route => {
      const body: TopicRequest = route.request().postDataJSON();
      requests.push(body);
      if (body.newsQuery === '外卖骑手') {
        await route.fulfill({ status:400,json:{ error:{ code:'BAD_REQUEST',message:'没找到相关报道。请换个关键词重试。' } } });
        return;
      }
      const response = await route.fetch({ postData:{ ...body,newsQuery:undefined,autoNews:undefined } });
      const topic: Topic = await response.json();
      const turn = topic.turns.at(-1)!;
      if (requests.length === 1) turn.newsSuggestion = '外卖骑手';
      if (body.newsQuery) {
        turn.answer = '这里的骑手能进驿站歇脚 [1]，和你说的那个路口差了一扇门。';
        turn.news = { query:body.newsQuery,items:[{
          title:'合成案例 · 骑手驿站开门迎客',date:'2026-01-06',url:'https://news.cctv.com/2026/01/06/synthetic.shtml',snippet:'驿站为骑手提供休息的场所。',
        }] };
        source = { url:turn.news.items[0]!.url,topicId:topic.id,turnId:turn.id };
      }
      await route.fulfill({ response,json:topic });
    });
    await app.evaluate(({ ipcMain, app }) => {
      ipcMain.removeHandler('inkframe:open-news');
      ipcMain.handle('inkframe:open-news',(_event,url,topicId,turnId) => {
        Reflect.set(app,'testNewsTarget',{ url,topicId,turnId });
        return false;
      });
    });
    await button('新对话').click();
    await input.fill('他把手机扣在桌上。');
    await button('查新闻').click();
    await expect(win.getByLabel('自动查新闻',{ exact:true })).not.toBeChecked();
    await button('本轮指定关键词').click();
    await expect(keywords).toBeFocused();
    await expect(button('发送')).toBeDisabled();
    await keywords.fill('草稿');
    await keywords.press('Escape');
    await expect(input).toBeFocused();
    await button('查新闻').click();
    await button('本轮指定关键词').click();
    await keywords.fill('不应发出');
    await button('只记下').click();
    await expect(turns).toHaveCount(1);
    await expect(keywords).toHaveCount(0);
    expect(requests).toHaveLength(0);
    await input.fill('那个路口没有地方能让骑手歇脚。');
    await input.press('Enter');
    const suggestion = button('查新闻 · 外卖骑手');
    await expect(suggestion).toBeEnabled();
    await expect(turns.last()).toContainText('未联网核实');
    await input.fill('说一件就好。');
    await suggestion.click();
    await expect(keywords).toHaveValue('外卖骑手');
    await expect(input).toHaveValue(/说一件就好。\n.*新闻事件/);
    await expect(button('移除回复引用')).toContainText('第 2 轮');
    await win.getByRole('button',{ name:/本轮范围/ }).click();
    const dialog = win.getByRole('dialog');
    await expect(dialog).toContainText('关键词「外卖骑手」');
    await expect(dialog).toContainText('360 资讯和央视网');
    await dialog.getByText(/对话角色 · 墨团/).click();
    await expect(dialog).toContainText('电影票');
    await button('回到输入').click();
    expect(requests.map(item => item.newsQuery)).toEqual([undefined]);
    await win.screenshot({ path:join(shots,'studio-news-draft.png'),scale:'css' });
    await input.press('Enter');
    await expect(win.getByRole('alert')).toContainText('换个关键词');
    await expect(keywords).toHaveValue('外卖骑手');
    await size(app,1100,760,1.5);
    await expect.poll(() => win.evaluate(() => window.innerWidth)).toBeLessThan(780);
    await keywords.fill('骑手驿站');
    await expect(keywords).toHaveValue('骑手驿站');
    await keywords.press('Enter');
    await expect(button('查新闻并重试')).toBeFocused();
    await button('查新闻并重试').press('Enter');
    await expect.poll(() => requests.map(r => r.newsQuery),{ timeout:3500 }).toEqual([undefined,'外卖骑手','骑手驿站']);
    const sources = win.getByRole('group',{ name:'新闻来源' });
    await expect(sources).toContainText('news.cctv.com');
    await expect(sources).toContainText('仅标题与摘要');
    await expect(sources).toContainText('2026-01-06');
    await expect(turns).toHaveCount(3);
    await expect(turns.last()).not.toContainText('未联网核实');
    await expect(keywords).toHaveCount(0);
    await noHorizontalOverflow(win);
    await expect(sources).toBeInViewport({ ratio:1 });
    const view = await app.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
    writeFileSync(join(shots,'studio-news-source.png'),Buffer.from(view,'base64'));
    await sources.getByRole('button',{ name:/合成案例/ }).click();
    await expect(button('复制新闻网址')).toBeVisible();
    expect(await app.evaluate(({ app }) => Reflect.get(app,'testNewsTarget'))).toEqual(source);
    await size(app,1100,760);
    await button('联想').last().click();
    await win.getByRole('button',{ name:/新闻事件/ }).click();
    await expect(keywords).toHaveValue('骑手驿站');
    await keywords.fill('外卖骑手');
    await button('发送').click();
    await expect(button('查新闻并重试')).toBeVisible();
    await button('取消联网查新闻').click();
    await button('重试回复').click();
    await expect(turns.last().locator('.studio-answer')).toBeVisible();
    expect(requests.map(item => item.newsQuery)).toEqual([undefined,'外卖骑手','骑手驿站','外卖骑手',undefined]);
    expect(requests.every(item => !item.autoNews)).toBe(true);
  } finally { await app.close(); await model.close(); }
});

test('一次开启自动查新闻，跨话题按需引用原文，查不到时继续聊，能随时关闭', async () => {
  const { app,win,model } = await prepareAnalyzed('studio-auto-news');
  const button = (name: string) => win.getByRole('button',{ name,exact:true });
  const automatic = win.getByRole('checkbox',{ name:'自动查新闻' });
  const input = win.getByLabel('写下想法');
  const turns = win.getByTestId('studio-turn');
  const requests: TopicRequest[] = [];
  try {
    await win.route('**/v1/topics/*/model',async route => {
      const body: TopicRequest = route.request().postDataJSON();
      requests.push(body);
      const response = await route.fetch({ postData:{ ...body,newsQuery:undefined,autoNews:undefined } });
      const topic: Topic = await response.json();
      const turn = topic.turns.at(-1)!;
      if (body.autoNews && requests.length === 1) {
        turn.answer = '看到一条报道，停下等红灯时，配送的倒计时也跟着停了 [1]。这下他有时间抬头看看街对面了。';
        turn.news = { automatic:true,query:'骑手 红灯停表',items:[
          { title:'合成报道 · 给骑手多留一点时间',date:'2026-02-02',url:'https://news.example.org/story/5328',read:true },
          { title:'合成报道 · 路口的最后一分钟',date:'2026-02-01',dateApprox:true,url:'https://paper.example.com/riders/111',read:true },
        ] };
      } else if (body.autoNews) {
        turn.newsMiss = 'unreadable';
        turn.answer = '我更关心他下一秒会不会停下来。';
      }
      await route.fulfill({ response,json:topic });
    });
    await button('新对话').click();
    await expect(input).toBeFocused();
    // 同一帧内再次打开新对话并移向下一控件，延后的自动聚焦不能让 Enter 落到输入框。
    await button('新对话').evaluate(async el => {
      el.click();
      document.querySelector<HTMLButtonElement>('.studio-news-toggle')!.focus();
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    await expect(button('查新闻')).toBeFocused();
    await button('查新闻').press('Enter');
    await expect(automatic).toBeFocused();
    await expect(automatic).not.toBeChecked();
    const menu = win.getByRole('group',{ name:'查新闻设置' });
    await expect(menu).toContainText('360 资讯和央视网');
    await expect(menu).toContainText('正文');
    await win.screenshot({ path:join(shots,'studio-auto-news-menu.png'),scale:'css' });
    await automatic.press('Space');
    await expect(input).toBeFocused();
    await expect(button('自动查新闻')).toBeVisible();
    await input.fill('骑手等完这个红灯，单子就超时了，谁替他买单？');
    await win.getByRole('button',{ name:/本轮范围/ }).click();
    await expect(win.getByRole('dialog')).toContainText('已开启自动查新闻');
    await button('回到输入').click();
    expect(requests).toHaveLength(0);
    await input.press('Enter');
    const sources = win.getByRole('group',{ name:'新闻来源' });
    await expect(sources.locator('summary')).toContainText('已读 2 篇原文');
    await expect(sources.getByRole('button')).toHaveCount(0);
    await sources.locator('summary').click();
    await expect(sources.getByRole('button',{ name:/news.example.org/ })).toContainText('已读原文');
    await expect(sources.getByRole('button',{ name:/paper.example.com/ })).toContainText('约 2026-02-01');
    await expect(win.getByLabel('新闻关键词')).toHaveCount(0);
    expect(requests[0]?.autoNews).toBe(true);
    expect(requests[0]?.newsQuery).toBeUndefined();
    await win.screenshot({ path:join(shots,'studio-auto-news.png'),scale:'css' });
    await button('联想').click();
    await win.getByRole('button',{ name:/新闻事件/ }).click();
    await expect(input).toHaveValue(/新闻事件/);
    await expect(win.getByLabel('新闻关键词')).toHaveCount(0);
    await input.press('Enter');
    await expect(turns.last()).toContainText('没能读到报道正文');
    await expect(turns.last()).toContainText('下一秒会不会停下来');
    await expect(button('重试回复')).toHaveCount(0);
    await button('自动查新闻').click();
    await button('本轮指定关键词').click();
    await expect(win.getByLabel('新闻关键词')).toBeFocused();
    await win.getByLabel('新闻关键词').fill('骑手驿站');
    await input.fill('那能在哪儿休息？');
    await expect(button('发送')).toBeEnabled();
    await button('发送').click();
    await expect(turns).toHaveCount(3);
    await expect(turns.last().locator('.studio-answer')).toBeVisible();
    expect(requests[2]?.newsQuery).toBe('骑手驿站');
    expect(requests[2]?.autoNews).toBeUndefined();
    await button('新对话').click();
    await expect(button('自动查新闻')).toBeVisible();
    await button('添加材料').click();
    await expect(win.getByLabel('自动整理')).not.toBeChecked();
    await win.getByLabel('自动整理').check();
    await win.keyboard.press('Escape');
    await input.fill('我想写个骑手，这一单迟到就要扣钱。');
    await input.press('Enter');
    await expect.poll(() => requests.map(r => r.task)).toEqual(['reply','reply','reply','reply','organize']);
    expect(requests[3]?.autoNews).toBe(true);
    expect(requests[4]?.autoNews).toBeUndefined();
    await button('自动查新闻').click();
    await expect(automatic).toBeChecked();
    await automatic.click();
    await button('新对话').click();
    await expect(button('查新闻')).toBeVisible();
    await input.fill('路口还是有很多骑手在等。');
    await input.press('Enter');
    await expect.poll(() => requests.length).toBe(6);
    expect(requests.at(-1)?.autoNews).toBeUndefined();
    // 等到模拟服务的最后一条响应真正渲染完，再关闭 Electron 和本地服务。
    await expect(turns.last().locator('.studio-answer')).toContainText('你还记得他先看了一眼');
  } finally { await app.close(); await model.close(); }
});
