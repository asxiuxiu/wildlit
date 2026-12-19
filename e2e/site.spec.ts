import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { launch, noHorizontalOverflow, open, repoRoot, shots } from './helpers';

test('从阅读沿着一段对话走到分镜和玩法，保留本机草稿，展示对话截图和正式版入口', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-site-'));
  const app = await launch(dir);
  try {
    const win = await open(app);
    win.setDefaultTimeout(15000);
    await win.emulateMedia({ reducedMotion:'reduce' });
    const page = pathToFileURL(join(repoRoot, 'site/index.html')).href;
    const name = 'InkFrame-1.2.3-mac-x64.dmg';
    const url = 'https://github.com/asxiuxiu/inkframe/releases/download/v1.2.3/' + name;
    let publication = 'missing';
    await win.route('https://api.github.com/**', route => publication === 'missing'
      ? route.fulfill({ status: 404, json: {} })
      : route.fulfill({ json: { tag_name: 'v1.2.3', prerelease: publication === 'preview',
        assets: [{ name, browser_download_url: publication === 'foreign' ? 'https://example.org/' + name : url, size: 120000000 }] } }));
    await win.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
      Object.defineProperty(Navigator.prototype, 'userAgentData', { configurable: true, get: () => ({platform:'macOS'}) });
      // 触屏 Windows 主机的多点触控会让模拟的 Mac 被识别为 iPad。
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 0 });
    });
    await win.goto(page);
    await expect(win.locator('[data-release-note]')).toContainText('尚未发布');
    await expect(win.locator('a[href$=".dmg"]')).toHaveCount(0);
    await expect(win.locator('h1')).toHaveText('想象在暗处生长');
    await expect(win.locator('.eyebrow')).toContainText('开发版预览');
    await expect(win.getByRole('tab')).toHaveCount(4);
    expect(await win.locator('img').evaluateAll(items => items.every(item => item.naturalWidth > 0))).toBe(true);
    mkdirSync(shots,{ recursive:true });
    await win.screenshot({ path:join(shots,'site-wide.png'),scale:'css' });
    await win.getByRole('link',{name:'灵感脉络'}).click();
    const panel = win.getByRole('tabpanel');
    await expect(panel).toContainText('在等');
    await panel.getByRole('button').click();
    await expect(panel).toContainText('分岔');
    await expect(win.getByRole('tab',{name:'换个念头'})).toBeFocused();
    await win.keyboard.press('ArrowRight');
    await expect(panel).toContainText('手部特写');
    await win.screenshot({ path:join(shots,'site-shot.png'),scale:'css' });
    await win.keyboard.press('End');
    await expect(panel).toContainText('手里的重量');
    await win.keyboard.press('Home');
    await expect(panel).toContainText('那把伞是干的');
    await win.locator('#desktop summary').click();
    await expect(win.locator('#desktop img')).toBeVisible();
    await win.locator('#desktop summary').click();
    await win.getByRole('link',{name:'查看桌面对话'}).click();
    await expect(win.locator('#desktop img')).toBeVisible();
    await expect(win.locator('#desktop')).toContainText('分岔');

    await win.setViewportSize({ width: 810, height: 900 });
    await win.getByRole('link',{ name:'回到顶部' }).click();
    await noHorizontalOverflow(win);
    await win.screenshot({ path:join(shots,'site-tablet.png'),scale:'css' });
    await win.setViewportSize({ width: 375, height: 810 });
    await win.getByRole('link',{ name:'回到顶部' }).click();
    await win.screenshot({ path:join(shots,'site-mobile.png'),scale:'css' });
    await win.locator('[data-ask]').last().click();
    await expect(win.locator('#try-question')).toContainText('留给谁');
    const note = win.getByRole('textbox');
    await note.fill('我的问题');
    await win.locator('[data-ask]').first().click();
    await expect(note).toHaveValue('我的问题');
    const file = join(dir,'note.txt');
    await app.evaluate(({session},path) => {
      session.defaultSession.once('will-download',(_event,item) => item.setSavePath(path));
    },file);
    await win.getByRole('button',{ name:'下载笔记' }).click();
    await expect.poll(() => existsSync(file) && readFileSync(file,'utf8').includes('我的问题')).toBe(true);
    expect(readFileSync(file,'utf8')).toContain('站台上的干伞');
    await win.locator('[data-clear]').click();
    await expect(note).toHaveValue('');
    await noHorizontalOverflow(win);
    await win.setViewportSize({ width:320,height:720 });
    await noHorizontalOverflow(win);

    const releases = 'https://github.com/asxiuxiu/inkframe/releases';
    for (publication of ['foreign','preview']) {
      await win.reload();
      await win.waitForLoadState('networkidle');
      if (publication === 'foreign') await expect(win.locator('[data-release-note]')).toContainText('暂无 macOS 安装包');
      await expect(win.locator('[data-download]')).toHaveAttribute('href',releases);
      await expect(win.locator('a[href$=".dmg"]')).toHaveCount(0);
    }
    publication = 'published';
    await win.reload();
    await expect(win.locator('[data-download]')).toHaveAttribute('href', url);
    await expect(win.locator('[data-release-details]')).toBeVisible();
    await noHorizontalOverflow(win);
  } finally {
    await app.close();
    rmSync(dir,{ recursive:true, force:true });
  }
});
