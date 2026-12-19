import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Topic } from '@inkframe/shared';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

test('回到一次闲谈的起点，保留原路与取材，沿另一条分支继续', async () => {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-trails-'));
  const app = await launch(dir);
  try {
    const page = await open(app);
    page.setDefaultTimeout(15000);
    const errors:Error[] = [];
    page.on('pageerror',e => errors.push(e));
    // 测持久化和导航，不接模型。每一条记录都走真实的桌面本地服务。
    async function note(message:string,topic?:Topic,branch = '') {
      const saved = await api<Topic>(page,'POST','/v1/topics',{
        id:topic?.id ?? randomUUID(),revision:topic?.revision ?? 0,purpose:topic?.purpose ?? 'collect',
        turnId:randomUUID(),message,branch,mode:'follow',only:false,sources:[],organize:false,exclude:[],chat:false,
      });
      expect(saved.status).toBe(200);
      return saved.data;
    }
    const older = await note('旧港的潮汐');
    await api(page,'PUT','/v1/topics/'+older.id,{revision:older.revision,action:{op:'settings',archived:true}});
    const first = await note('早上路过一栋楼，天刚亮，整栋楼的灯都开了。');
    const id = first.id;
    const path = '/v1/topics/'+id;
    const named = await api<Topic>(page,'PUT',path,{revision:first.revision,action:{op:'settings',title:'路过的那栋楼'}});
    const last = await note('假设这里是钟楼。',named.data);
    expect((await api(page,'PUT',path+'/references',{
      id:randomUUID(),revision:0,keep:'只留清晨逆光的感觉',avoid:'不要霓虹',link:'https://example.com/video',
    })).status).toBe(200);
    await page.reload();
    await page.getByRole('button',{name:'灵感脉络'}).click();
    const trails = page.getByTestId('trails');
    const main = trails.locator('.trail-journey');
    await expect(main).toContainText(first.turns[0]!.message);
    await expect(main).toContainText('只留清晨逆光的感觉');
    await main.getByRole('button',{name:'取材'}).click();
    await expect(main).toContainText('https://example.com/video');
    await expect(main).not.toContainText('假设这里是钟楼');
    await main.getByRole('button',{name:'全部',exact:true}).click();
    const create = main.getByRole('button',{name:'从这里分岔'}).first();
    await create.click();
    await expect(page.getByLabel('分支名称')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(create).toBeFocused();
    await create.click();
    await page.getByLabel('分支名称').fill('气象站');
    await page.getByRole('button',{name:'沿新分支继续'}).click();
    await expect(page.getByLabel('讨论范围')).toHaveValue('气象站');
    const current = (await api<Topic>(page,'GET',path)).data;
    expect(current).toMatchObject({id,purpose:'plan',turns:last.turns,forks:[{name:'气象站',turnId:first.turns[0]!.id}]});
    const next = await note('雨停了，灯才亮。',current,'气象站');
    const turn = next.turns.at(-1)!;
    const adopted = (await api<Topic>(page,'PUT',path,{revision:next.revision,action:{
      op:'adopt',id:turn.id,speaker:'author',body:'雨停了，灯才亮。',kind:'video',
      bodies:['近景，窗沿最后一滴水落下。','全景，气象站的窗户一扇接一扇地亮起来。'],
    }})).data;
    const shot = adopted.ideas.at(-1)!;
    expect((await api(page,'PUT',path,{revision:adopted.revision,action:{op:'change',id:shot.id,state:'decided'}})).status).toBe(200);
    await page.reload();
    await page.getByRole('button',{name:'灵感脉络'}).click();
    await expect(main).toContainText('假设这里是钟楼');
    await expect(main).toContainText('雨停了，灯才亮。');
    await main.getByRole('button',{name:'产出'}).click();
    await expect(main.locator('[data-kind="adopt"] .trail-work')).toHaveCount(2);
    await expect(main.locator('[data-kind="adopt"]')).toContainText(shot.body);
    await main.getByRole('button',{name:'转折'}).click();
    await expect(main.locator('[data-kind="choice"]')).toContainText('已留 → 已定');
    await main.getByRole('button',{name:'全部',exact:true}).click();
    await expect(main.getByRole('button',{name:'全部',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(main.locator('[data-kind="reference"]')).toBeVisible();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await noHorizontalOverflow(page);
    mkdirSync(shots,{recursive:true});
    await captureWindow(app,join(shots,'trails.png'));
    await main.getByLabel('分支路径').selectOption({label:'气象站'});
    await expect(main).toContainText(first.turns[0]!.message);
    await expect(main).not.toContainText('假设这里是钟楼');
    await expect(main).toContainText('雨停了，灯才亮。');
    await create.click();
    await page.getByLabel('分支名称').fill('气象站');
    await page.getByRole('button',{name:'沿新分支继续'}).click();
    await expect(page.getByRole('dialog')).toContainText('已经用过这个名字');
    await expect(page.getByLabel('分支名称')).toHaveValue('气象站');
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await trails.getByRole('searchbox').fill('潮汐');
    await expect(trails.locator('.trail-index')).toContainText('已归档');
    await trails.locator('.trail-index').getByRole('button',{name:/旧港/}).click();
    await expect(main).toContainText('旧港的潮汐');
    await size(app,960,720,1.5);
    await noHorizontalOverflow(page);
    await main.locator('.trail-back').click();
    await trails.getByRole('searchbox').fill('气象站');
    await trails.locator('.trail-index').getByRole('button',{name:/路过/}).click();
    await expect(main).toContainText('雨停了，灯才亮。');
    await noHorizontalOverflow(page);
    await captureWindow(app,join(shots,'trails-narrow.png'));
    await main.getByRole('button',{name:'回到对话'}).first().click();
    await expect(page.locator('#turn-'+first.turns[0]!.id)).toBeVisible();
    expect(errors).toEqual([]);
  } finally { await app.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('从书中一句话想到自己的画面，脉络中保留两个出处并可精确回看', async () => {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-reading-trail-'));
  const app = await launch(dir);
  try {
    const page = await open(app);
    page.setDefaultTimeout(15000);
    const button = (name:string) => page.getByRole('button',{name,exact:true});
    await button('书库').click();
    await page.getByTestId('import-book').click();
    await page.getByTestId('choose-file').click();
    await expect(page.getByText('识别章节')).toBeVisible({timeout:60000});
    await page.getByTestId('wizard-next').click();
    await page.getByTestId('wizard-confirm').click();
    await expect(page.getByTestId('chapter-title')).toHaveText('第1章 夜行',{timeout:60000});
    const paragraph = page.getByTestId('reader-scroll').locator('[data-block-id]').filter({hasText:'骨笼的轻响'}).first();
    const quote = await paragraph.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
      return selection.toString().trim();
    });
    await button('记个念头').click();
    const thought = '我脑海里是一条白得发亮的走廊，两边的风铃却都没动。';
    await page.getByLabel('我的念头').fill(thought);
    await button('只记下').click();
    await page.getByTestId('toast-action').click();
    await button('查看脉络').click();
    const trails = page.getByTestId('trails');
    await trails.getByRole('button',{name:'取材'}).click();
    await expect(trails.locator('.trail-source p')).toHaveText(quote);
    await expect(trails.locator('.trail-event > .trail-text')).toHaveText(thought);
    await button('回到原文').click();
    await expect(page.getByTestId('chapter-title')).toHaveText('第1章 夜行');
    await expect(page.getByTestId('evidence-highlight').locator('.evidence-box').first()).toBeVisible();
    await noHorizontalOverflow(page);
  } finally { await app.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('长脉络保留首尾，可按分支回看改口前一轮，取材核对失败后可以重试', async () => {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-long-trail-'));
  const app = await launch(dir);
  try {
    const page = await open(app);
    const at = (n:number) => new Date(Date.UTC(2026,11,19,8,n)).toISOString();
    const topic:Topic = {
      id:randomUUID(), revision:56, updatedAt:at(56), title:'涨潮前后的码头', purpose:'collect',
      paused:false, archived:false, question:'', branches:[], ideas:[], ties:[], versions:[],
      turns:Array.from({length:56},(_,n) => ({
        id:randomUUID(), at:at(n), message:'码头观察第 '+(n+1)+' 轮。', branch:'', mode:'follow',
        chat:false, only:false, organize:false, done:true, correction:false, excluded:false, exclude:[], sources:[],
      })),
    };
    topic.turns[54]!.message = '我以为是黄灯。';
    topic.turns[55]!.message = '看错了，是红灯。';
    topic.turns[55]!.correction = true;
    topic.turns[12]!.sources = [{ kind:'topic', id:randomUUID(), item:randomUUID(), title:'旧游记',
      attribution:'原话', stamp:'1', excerpt:'退潮后能看到石阶。' }];
    const path = join(dir,'long-trail.json');
    const row = { id:topic.id, revision:topic.revision, content:JSON.stringify(topic), updated_at:topic.updatedAt };
    writeFileSync(path,JSON.stringify({format:'inkframe-export',version:1,tables:{topic:[row]},lenses:[]}));
    expect((await api(page,'POST','/v1/import',{path})).status).toBe(200);
    await page.reload();
    await page.getByRole('button',{name:'灵感脉络'}).click();
    const main = page.locator('.trail-journey');
    await expect(main.locator('.trail-event')).toHaveCount(48);
    await expect(main).toContainText(topic.turns[0]!.message);
    await expect(main).toContainText(topic.turns[55]!.message);
    await main.getByRole('button',{name:/中间折叠了 8 条/}).press('Enter');
    await expect(main.locator('.trail-event')).toHaveCount(56);
    await main.getByRole('button',{name:'收起中间记录'}).press('Enter');
    await expect(main.locator('.trail-event')).toHaveCount(48);
    await main.getByRole('button',{name:'转折'}).click();
    await main.getByText('改口前一轮').press('Enter');
    await expect(main.getByText('我以为是黄灯。')).toBeVisible();
    await expect(main.getByText('看错了，是红灯。')).toBeVisible();
    await page.route('**/v1/topics/resolve',route => route.abort());
    await main.getByRole('button',{name:'取材'}).click();
    const retry = main.getByRole('button',{name:'未能核对来源，重试'});
    await expect(retry).toBeVisible();
    await page.unroute('**/v1/topics/resolve');
    await retry.press('Enter');
    await expect(main).toContainText('来源已移除或不可用，保留当时的摘录。');
    await expect(main).toContainText('退潮后能看到石阶。');
    await expect(main.getByRole('button',{name:'查看来源'})).toHaveCount(0);
    await noHorizontalOverflow(page);
  } finally { await app.close(); rmSync(dir,{recursive:true,force:true,maxRetries:8}); }
});
