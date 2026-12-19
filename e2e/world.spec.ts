import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Topic } from '@inkframe/shared';
import { api, captureWindow, launch, open, size, shots, noHorizontalOverflow } from './helpers';

async function observe(win:Page,message:string) {
  const result = await api<Topic>(win,'POST','/v1/topics',{
    id:crypto.randomUUID(),revision:0,purpose:'plan',turnId:crypto.randomUUID(),chat:false,mode:'follow',
    branch:'',message,only:true,organize:false,exclude:[],sources:[],
  });
  expect(result.status).toBe(200);
  await win.reload();
  await win.locator('.rail-line').filter({hasText:result.data.title}).click();
  return result.data;
}

test('从个人观察到情节提纲、分镜和玩法，主动保留原话，改写和导出只带所选材料', async () => {
  mkdirSync(shots,{recursive:true});
  const dir = mkdtempSync(join(tmpdir(),'wildlit-ideas-'));
  const app = await launch(dir);
  try {
    const win = await open(app);
    const button = (name:string) => win.getByRole('button',{name,exact:true});
    const field = (name:string) => win.getByRole('textbox',{name,exact:true});
    const card = (text:string) => win.locator('.world-card').filter({has:win.locator('.world-body').filter({hasText:text})});
    const dialog = win.getByRole('dialog');
    const draft = win.getByRole('region',{name:'构思稿',exact:true});
    const brief = win.getByLabel('交付提示词内容');
    const original = '读一本写人类消失的小说时，我总觉得空城里还会有一班车准点到站。';
    const scene = '车上没人，却有人替最后一位居民保留了靠窗的位置。';
    const requests:string[] = [];
    win.on('request',r => { if (r.url().endsWith('/model') || r.url().endsWith('/generate')) requests.push(r.url()); });
    const source = await observe(win,original);
    await button('原话留到构思稿').click();
    await dialog.getByLabel('归入').selectOption('novel');
    await expect(dialog.getByLabel('小说构思要点')).toHaveValue(original);
    await dialog.getByLabel('小说构思要点').fill(scene);
    await button('保留并查看').click();
    await expect(win.getByRole('region',{name:'情节提纲'})).toContainText(scene);
    await expect(draft).not.toContainText('试读');
    await expect(draft.getByLabel('场景片段')).toHaveCount(0);
    await button('补充与导出').click();
    await card(scene).getByRole('checkbox').check();
    await expect(brief).toContainText('不得代写');
    await expect(brief).not.toContainText(original);
    await field('场景要点').fill('还在考虑的另一个开场');
    await card(scene).getByLabel('从这条材料继续').selectOption('video');
    await expect(win.getByLabel(/记录选中的/)).toBeChecked();
    await field('画面与动作').fill('空镜停三秒，只有车门提示音。');
    await field('运镜').fill('固定镜头');
    await win.route('**/v1/topics',route => route.request().method() === 'POST' ? route.abort() : route.continue());
    await button('加入构思稿').click();
    await expect(draft.getByRole('alert')).toBeVisible();
    await expect(field('运镜')).toHaveValue('固定镜头');
    await win.unroute('**/v1/topics');
    await button('加入构思稿').click();
    await expect(brief).toContainText('固定镜头');
    await expect(brief).toContainText(scene);
    await win.getByLabel('交付用途').selectOption({label:'首尾帧'});
    await expect(brief).toContainText('首帧');
    await card('固定镜头').getByRole('button',{name:'修改'}).click();
    await dialog.getByLabel('运镜').fill('缓慢拉远');
    await button('保存修改').click();
    await expect(brief).toContainText('缓慢拉远');
    await button('小说').click();
    await expect(field('场景要点')).toHaveValue('还在考虑的另一个开场');
    await card('缓慢拉远').getByLabel('从这条材料继续').selectOption('game');
    await field('核心动作').fill('决定给车灯还是站台供电');
    await field('规则与代价').fill('电池只能点亮其中一处');
    await button('加入构思稿').click();
    await expect(brief).toContainText('供电');
    await expect(brief).not.toContainText(scene);
    await button('素材').click();
    await field('素材描述').fill('锈迹斑斑的双面站牌');
    await field('规格').fill('正面与侧面');
    await button('加入构思稿').click();
    await expect(brief).toContainText('锈迹斑斑');
    await button('对白').click();
    await field('台词').fill('请小心脚下。');
    await field('触发条件').fill('玩家恢复月台供电');
    await button('加入构思稿').click();
    await expect(brief).toContainText('请小心脚下');
    await button('关系图').click();
    await expect(dialog.getByTestId('graph-canvas')).toBeVisible();
    await win.keyboard.press('Escape');
    const output = join(dir,'materials.json');
    await app.evaluate(({BrowserWindow},file) => {
      BrowserWindow.getAllWindows()[0]!.webContents.session.once('will-download',(_event,item) => item.setSavePath(file));
    },output);
    await button('导出素材与语料').click();
    await expect.poll(() => existsSync(output)).toBe(true);
    const saved = readFileSync(output,'utf8');
    expect(JSON.parse(saved)).toMatchObject({
      materials:[{template:'分镜'},{template:'玩法'},{template:'素材'},{template:'对白'}],
      links:expect.arrayContaining([{from:2,to:1,type:'来自'}]),
    });
    expect(saved).not.toMatch(/靠窗的位置|固定镜头|另一个开场|读一本/);
    const topic = (await api<Topic[]>(win,'GET','/v1/topics')).data[0]!;
    expect(topic.ideas.find(i=>i.kind==='novel')).toMatchObject({turns:[source.turns[0]!.id],origin:'author',adopted:{start:0,end:original.length}});
    await win.screenshot({path:join(shots,'world.png'),scale:'css'});
    await size(app,1100,840,1.55);
    await noHorizontalOverflow(win);
    expect(await draft.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await captureWindow(app,join(shots,'world-small.png'));
    expect(requests).toEqual([]);
  } finally { await app.close(); }
});

test('多镜头先审阅再拆分，单镜带入影像，重启后分镜和顺序仍可追溯',async () => {
  mkdirSync(shots,{recursive:true});
  const dir = mkdtempSync(join(tmpdir(),'wildlit-shots-'));
  let app = await launch(dir);
  try {
    let win = await open(app);
    const button = (name:string) => win.getByRole('button',{name,exact:true});
    const topic = await observe(win,[
      '从一次候车的记忆开始。',
      '镜头 1（3 秒）','画面：车窗上反射站台的灯。','景别与机位：平视特写','运镜：固定','声音：闸机响了一声',
      '镜头 2（5 秒）','画面：灯光映出空座。','景别与机位：低机位','运镜：慢推','声音：广播停止',
    ].join('\n'));
    await button('原话留到构思稿').click();
    const dialog = win.getByRole('dialog');
    await expect(dialog.getByLabel(/按镜头拆分/)).toBeChecked();
    await dialog.getByLabel('声音').last().fill('风声消失');
    await win.screenshot({path:join(shots,'keep-shots.png'),scale:'css'});
    await button('保留并查看').click();
    await expect(win.getByRole('region',{name:'分镜表'})).toContainText('合计 8 秒');
    const rows = win.locator('.review-pages article');
    await expect(rows).toHaveCount(2);
    await button('上移第 2 条').click();
    await expect(rows.first()).toContainText('风声消失');
    await expect(rows.last()).toContainText('从 5 秒开始');
    await win.screenshot({path:join(shots,'world-video.png'),scale:'css'});
    await expect(button('复制镜头提示词')).toHaveCount(2);
    await rows.first().getByRole('button',{name:'带到影像'}).click();
    const prompt = win.getByLabel('镜头描述');
    await expect(prompt).toHaveValue(/空座[\s\S]*慢推[\s\S]*风声消失/);
    await expect(prompt).not.toHaveValue(/站台|闸机|广播/);
    await button('回到构思稿').click();
    await rows.last().getByRole('button',{name:'带到影像'}).click();
    await button('取消').click();
    await expect(rows.first()).toContainText('风声消失');
    await app.close();
    app = await launch(dir);
    win = await open(app);
    await win.locator('.rail-line').filter({hasText:topic.title}).click();
    await button('构思稿').click();
    await expect(win.locator('.review-pages article').first()).toContainText('风声消失');
    await button('脉络').click();
    const recorded = win.locator('.trail-text').filter({hasText:'灯光映出空座'});
    await recorded.getByRole('button',{name:'展开全文'}).click();
    await expect(recorded).toContainText('风声消失');
  } finally { await app.close(); }
});

test('一个画面就能独立保留和交付，不引入其他创作形式；能从构思稿直接回到原话', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(),'wildlit-picture-')));
  try {
    const win = await open(app);
    const button = (name:string) => win.getByRole('button',{name,exact:true});
    const picture = '雨后校门外有一排只进不出的脚印，画幅 16:9，低机位。';
    const original = '可复制的绘图提示词：\n\n'+picture;
    await observe(win,original);
    await button('原话留到构思稿').click();
    await win.getByRole('dialog').getByLabel('归入').selectOption('image');
    await button('保留并查看').click();
    await expect(win.getByRole('region',{name:'画面构思'})).toContainText(picture);
    await expect(win.getByLabel('构思稿分类').getByRole('button',{name:'视频'})).toHaveCount(0);
    await button('带到影像').click();
    await expect(win.getByLabel('画面描述')).toHaveValue(picture);
    await expect(button('复制提示词')).toBeVisible();
    await button('回到构思稿').click();
    await button('回看原话').click();
    await expect(button('原话留到构思稿')).toBeVisible();
    await expect(win.locator('main')).toContainText('可复制的绘图提示词');
  } finally { await app.close(); }
});
