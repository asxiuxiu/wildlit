import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { api, captureWindow, launch, open, size, shots, noHorizontalOverflow } from './helpers';

test('没有创作目标也可以使用，随时展开或换方向，不替用户发消息', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wildlit-desk-'));
  const app=await launch(dir);
  mkdirSync(shots,{recursive:true});
  try {
    const win=await open(app);
    const button=(name:string)=>win.getByRole('button',{name,exact:true});
    const input=win.getByLabel('写下想法',{exact:true});
    const turns=win.getByTestId('studio-turn');
    await expect(input).toBeFocused();
    await expect(win.getByRole('navigation',{name:'主导航'})).not.toContainText(/小说|视频|游戏|身份|新建世界/);
    await expect(button('展开构思')).toHaveCount(0);
    await input.fill('视频里有人把伞收好，放到另一扇门边。');
    await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    await expect(turns).toHaveCount(0);
    await button('只记下').click();
    await expect(turns).toHaveCount(1);
    await expect(button('构思稿')).toHaveCount(0);
    await input.fill('我的想法还没打完');
    await button('展开构思').click();
    await button('小说构思').click();
    await expect(button('构思稿')).toBeVisible();
    await expect(input).toHaveValue('我的想法还没打完');
    await button('小说构思').click();
    await button('画面构思').click();
    await expect(input).toHaveValue('我的想法还没打完');
    await input.clear();
    await button('画面构思').click();
    await button('视频构思').click();
    await button('视频构思').click();
    await button('拆成分镜').click();
    await expect(input).toHaveValue(/镜/);
    await expect(turns).toHaveCount(1);
    await input.clear();
    await button('视频构思').click();
    await button('游戏构思').click();
    await expect(input).toHaveValue(/玩家/);
    await button('游戏构思').click();
    await button('回到闲聊').click();
    await expect(input).toHaveValue('');
    await expect(turns).toHaveCount(1);
    await expect(win.locator('.rail-line')).toHaveCount(1);
    await size(app,960,640,1.25);
    await expect(button('展开侧栏')).toBeVisible();
    await expect.poll(()=>win.locator('.studio-box').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await noHorizontalOverflow(win);
    await captureWindow(app,join(shots,'wildlit-compact.png'));
    await button('新对话').click();
    await expect(turns).toHaveCount(0);
    await button('搜索对话').click();
    const search=win.getByRole('searchbox',{name:'搜索对话内容'});
    await search.fill('另一扇门');
    await search.press('Enter');
    await expect(turns).toHaveCount(1);
    await expect(button('展开构思')).toBeVisible();
    await noHorizontalOverflow(win);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('视频出处可以跟随第一句保存，原话直接留稿，无需预选方向',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wildlit-origin-'));
  const app=await launch(dir);
  try {
    const win=await open(app);
    const button=(name:string)=>win.getByRole('button',{name,exact:true});
    const input=win.getByLabel('写下想法',{exact:true});
    const video='雨后的旧影厅';
    const requests:string[]=[];
    win.on('request',r=>{if (r.url().includes('clip.example')) requests.push(r.url());});
    await button('添加材料').click();
    await button('附上出处').click();
    await win.getByLabel('出处类型').selectOption('video');
    await win.getByLabel('出处标题').fill(video);
    await win.getByLabel('出处链接').fill('file:///recording');
    await button('保存出处').click();
    await expect(win.getByRole('alert')).toBeVisible();
    await win.getByLabel('出处链接').fill('https://clip.example/watch/11');
    await button('保存出处').click();
    await input.fill('我想把散场后那几秒拍成短片，先把灯关掉。');
    await win.reload();
    await expect(button('编辑出处')).toContainText(video);
    await button('只记下').click();
    await expect(button('编辑出处')).toHaveCount(0);
    await expect(win.getByTestId('studio-turn')).toContainText(video);
    await button('原话留到构思稿').click();
    await button('取消').click();
    await expect(button('构思稿')).toHaveCount(0);
    await input.fill('听见了脚步，却看不见人。');
    await button('原话留到构思稿').click();
    await button('保留').click();
    await expect(button('构思稿')).toBeVisible();
    await expect(input).toHaveValue('听见了脚步，却看不见人。');
    await button('灵感脉络').click();
    await win.getByLabel('搜索脉络').fill(video);
    await expect(win.getByTestId('trails')).toContainText(video);
    await expect(button('复制出处链接').first()).toBeVisible();
    await expect(win.locator('.rail-line')).toHaveCount(1);
    expect(requests).toEqual([]);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('旧版两份未发送的草稿互不覆盖，只有本人选择后才打开旧构思',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wildlit-recover-'));
  const app=await launch(dir);
  try {
    const win=await open(app);
    const input=win.getByLabel('写下想法',{exact:true});
    await expect(input).toBeVisible();
    const workspace=await api<{dataDir:string}>(win,'GET','/v1/workspace');
    await win.evaluate(path=>{
      localStorage.setItem('inkframe:studio:'+path+':plan:new:draft:','那把没有打开过的伞');
      localStorage.setItem('inkframe:studio:'+path+':collect:new:draft:','头班车上的人');
    },workspace.data.dataDir);
    await win.reload();
    await expect(input).toHaveValue('头班车上的人');
    await win.getByRole('button',{name:'继续旧版未发送的构思草稿'}).click();
    await expect(input).toHaveValue('那把没有打开过的伞');
    await win.getByRole('button',{name:'只记下'}).click();
    await expect(win.getByTestId('studio-turn')).toHaveCount(1);
    await win.getByRole('button',{name:'新对话',exact:true}).click();
    await expect(input).toHaveValue('头班车上的人');
    await expect(win.getByRole('button',{name:'继续旧版未发送的构思草稿'})).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
