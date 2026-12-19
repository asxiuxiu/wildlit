import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

test('最近对话分页不读取整库，加载失败可恢复，搜索能定位更早的分支原话', async () => {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-directory-'));
  const app = await launch(dir);
  try {
    const win = await open(app);
    const old = randomUUID();
    const first = randomUUID();
    const save = async (id:string,message:string,revision = 0,branch = '',turnId:string = randomUUID()) => {
      const result = await api(win,'POST','/v1/topics',{id,revision,turnId,message,branch,
        purpose:branch || id === old ? 'plan' : 'collect',chat:false,mode:'follow',only:false,organize:false,exclude:[],sources:[]});
      expect(result.status).toBe(200);
    };
    await save(old,'旧桥边的树',0,'',first);
    await save(old,'雾里传来汽笛声。',1,'渡口');
    for (let i=0; i<45; i++) await save(randomUUID(),'对话 '+i);
    const details:string[] = [];
    let lists = 0;
    win.on('request',r => {
      const path = new URL(r.url()).pathname;
      if (r.method() !== 'GET') return;
      if (path === '/v1/topics') lists++;
      if (/^\/v1\/topics\/[a-f0-9-]+$/.test(path)) details.push(path);
    });
    await win.reload();
    const input = win.getByLabel('写下想法');
    const recent = win.locator('.rail-line');
    const rail = win.locator('.rail-recent');
    await expect(input).toBeFocused();
    await expect(recent).toHaveCount(40);
    expect(details).toEqual([]);
    await input.fill('留在这里的草稿');
    await win.route('**/v1/topic-directory',route => route.abort(),{times:1});
    await rail.getByRole('button',{name:'加载更多'}).press('Enter');
    await rail.getByRole('button',{name:'读取失败，重试'}).click();
    await expect(recent).toHaveCount(46);
    await expect(input).toHaveValue('留在这里的草稿');
    await win.getByRole('button',{name:'添加材料',exact:true}).click();
    await win.getByRole('button',{name:'找旧话',exact:true}).click();
    await win.getByLabel('搜索旧话').fill('雾里传来汽笛');
    await expect(win.getByRole('dialog').locator('.ink-tile')).toHaveCount(1);
    await win.keyboard.press('Escape');
    await expect(input).toHaveValue('留在这里的草稿');
    await recent.filter({hasText:'旧桥边的树'}).click();
    await expect(win.locator('#turn-'+first)).toBeVisible();
    expect(details).toEqual(['/v1/topics/'+old]);
    await win.getByRole('button',{name:'新对话',exact:true}).click();
    await expect(input).toHaveValue('留在这里的草稿');
    await size(app,1050,720,1.5);
    await input.press('Control+k');
    const search = win.getByRole('searchbox',{name:'搜索对话内容'});
    await search.fill('汽笛');
    await expect(win.getByRole('dialog')).toContainText('雾里传来汽笛声');
    await noHorizontalOverflow(win);
    mkdirSync(shots,{recursive:true});
    await win.getByRole('dialog').evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await captureWindow(app,join(shots,'topic-directory.png'));
    await search.press('Enter');
    await expect(win.getByLabel('讨论范围')).toHaveValue('渡口');
    await expect(win.getByTestId('studio-turn').last()).toContainText('雾里传来汽笛声');
    expect(lists).toBe(0);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
