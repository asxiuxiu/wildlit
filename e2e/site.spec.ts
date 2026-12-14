import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { launch, open, repoRoot } from './helpers';

test('官网演示、手机布局、未发布和正式下载入口', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'inkframe-site-')));
  try {
    const win = await open(app);
    const page = pathToFileURL(join(repoRoot, 'site/index.html')).href;
    const name = 'InkFrame-1.2.3-mac-x64.dmg';
    const url = 'https://github.com/asxiuxiu/inkframe/releases/download/v1.2.3/' + name;
    let published = false;
    await win.route('https://api.github.com/**', route => published
      ? route.fulfill({ json: { tag_name: 'v1.2.3', assets: [{ name, browser_download_url: url, size: 120000000 }] } })
      : route.fulfill({ status: 404, json: {} }));
    await win.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
    });
    await win.goto(page);
    await expect(win.locator('[data-release-note]')).toContainText('尚未发布');
    await expect(win.locator('a[href$=".dmg"]')).toHaveCount(0);
    await win.locator('[data-play]').click();
    const video = win.locator('video');
    await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    expect(await video.evaluate(v => (v as HTMLVideoElement).duration)).toBeCloseTo(30, 1);
    await win.getByRole('button', { name: '关闭' }).click();
    await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).paused)).toBe(true);
    await win.setViewportSize({ width: 375, height: 810 });
    await win.locator('[data-ask]').last().click();
    await expect(win.locator('#try-question')).toContainText('回应');
    const note = win.locator('.try-card textarea');
    await note.fill('我的问题');
    await win.locator('[data-ask]').first().click();
    await expect(note).toHaveValue('我的问题');
    await win.locator('[data-clear]').click();
    await expect(note).toHaveValue('');
    expect(await win.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    published = true;
    await win.reload();
    await expect(win.locator('[data-download]')).toHaveAttribute('href', url);
    await expect(win.locator('.hero-actions a').last()).toHaveAttribute('href', url);
  } finally { await app.close(); }
});
