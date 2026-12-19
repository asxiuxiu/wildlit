import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import type { Topic } from '@inkframe/shared';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { api, captureWindow, launch, noHorizontalOverflow, open, shots, size } from './helpers';

async function syntheticFrames(win:Page) {
  return win.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const ctx = canvas.getContext('2d')!;
    function paint(x:number) {
      const sky = ctx.createLinearGradient(0,0,0,270);
      sky.addColorStop(0,'#173c50');
      sky.addColorStop(.7,'#dcad7d');
      sky.addColorStop(1,'#3e6875');
      ctx.fillStyle = sky;
      ctx.fillRect(0,0,480,270);
      ctx.fillStyle = '#ffdca0';
      ctx.beginPath();
      ctx.arc(307,116,39,0,2*Math.PI);
      ctx.fill();
      ctx.fillStyle = '#122939';
      ctx.fillRect(0,180,480,8);
      for (let i = 0; i < 7; i++) ctx.fillRect(i*80+10,185,7,90);
      ctx.fillRect(x,158,155,26);
      ctx.fillStyle = '#ffdb90';
      for (let i = 0; i < 9; i++) ctx.fillRect(x+i*16+7,164,9,6);
    }
    paint(90);
    const image = canvas.toDataURL().split(',')[1]!;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    const end = new Promise<Blob>(resolve => { recorder.ondataavailable = e => resolve(e.data); });
    recorder.start();
    for (let x = 90; x < 240; x += 30) {
      paint(x);
      await new Promise(resolve => setTimeout(resolve,110));
    }
    recorder.stop();
    const bytes = new Uint8Array(await (await end).arrayBuffer());
    stream.getTracks().forEach(track => track.stop());
    return { image,video:btoa(Array.from(bytes,x => String.fromCharCode(x)).join('')) };
  });
}

// 使用合成的个人观察和采纳的构思，外部图像、视频服务才用本地替身。
async function openMedia(win:Page,notes: Array<['novel'|'game'|'visual',string]> = []) {
  const title = '末班车已经开走了，为什么时刻表还亮着？';
  const base = {purpose:'plan',chat:false,mode:'follow',branch:'',only:true,organize:false,exclude:[],sources:[]};
  const result = await api<Topic>(win,'POST','/v1/topics',{...base,id:crypto.randomUUID(),
    turnId:crypto.randomUUID(),revision:0,message:title});
  expect(result.status).toBe(200);
  let topic = result.data;
  for (const [kind,body] of notes) {
    const keep = await api<Topic>(win,'PUT','/v1/topics/'+topic.id,{revision:topic.revision,action:{
      op:'adopt',id:topic.turns[0]!.id,speaker:'author',body:title,kind,bodies:[body],
    }});
    expect(keep.status).toBe(200);
    topic = keep.data;
  }
  await win.reload();
  await win.locator('.rail-line').filter({hasText:topic.title}).click();
  await win.getByRole('button',{name:'影像',exact:true}).click();
  await expect(win.getByLabel('所属构思')).toHaveValue(topic.id);
  return topic;
}

test('影像服务从对话接入，画面可带进视频首帧，预览、重试、下载和删除仅作用于本话题',async () => {
  mkdirSync(shots,{recursive:true});
  const dir = mkdtempSync(join(tmpdir(),'wildlit-media-'));
  const app = await launch(dir);
  let media = {image:'',video:''};
  const calls:string[] = [];
  const toolArgs: Record<string,string|number>[] = [];
  const server = createServer((req,res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data',chunk => body += chunk);
    req.on('end',() => {
      calls.push(req.url ?? '');
      if (calls.length === 1) return; // 明确停止
      if (calls.length === 2) { res.writeHead(429); res.end(); return; }
      res.setHeader('Content-Type','application/json');
      if (req.url === '/v1/images/generations') return res.end(JSON.stringify({ data:[{ b64_json:media.image }] }));
      const rpc = JSON.parse(body);
      if (rpc.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      if (rpc.method === 'tools/call') toolArgs.push(rpc.params.arguments);
      const result = rpc.method === 'initialize' ? {protocolVersion:rpc.params.protocolVersion, capabilities:{tools:{}}} :
        { structuredContent:{data:media.video},content:[] };
      res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));
    });
  });
  try {
    await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const win = await open(app);
    const button = (name:string) => win.getByRole('button',{ name,exact:true });
    const studio = win.getByRole('region',{name:'影像工作台'});
    const dialog = win.getByRole('dialog');
    const preview = button('预览生成请求');
    const confirm = button('确认发送并生成');
    const world = win.getByLabel('所属构思');
    const concept = '最后一列火车，逆光，窗户里留着暖光';
    const topic = await openMedia(win,[['visual',concept]]);
    await expect(studio).toBeVisible();
    await win.screenshot({path:join(shots,'media-start.png'),scale:'css',animations:'disabled'});
    media = await syntheticFrames(win);
    await button('选取材料').click();
    await dialog.getByRole('checkbox',{name:/最后一列火车/}).check();
    await button('加入描述').click();
    await expect(button('回到构思稿')).toBeVisible();
    const id = await world.inputValue();
    expect(id).toBeTruthy();
    await expect(win.getByLabel('画面描述')).toHaveValue(concept);
    await button('接入模型或 MCP 工具').click();
    await button('添加服务').click();
    await win.getByLabel('服务名称').fill('本机概念图');
    await win.getByLabel('模型 ID').fill('synthetic-image');
    await win.getByLabel('服务地址').fill('http://example.org/');
    await button('保存服务').click();
    await expect(dialog.getByRole('alert')).toContainText('HTTPS');
    await win.getByLabel('服务地址').fill(base + '/v1');
    await button('保存服务').click();
    await expect(dialog).toHaveCount(0);
    await preview.click();
    await expect(dialog).toContainText(concept);
    await expect(dialog).not.toContainText(topic.title);
    await win.keyboard.press('Escape');
    expect(calls).toHaveLength(0);
    await preview.click();
    await confirm.click();
    await expect.poll(() => calls.length).toBe(1);
    await button('停止等待').click();
    await expect(studio.getByRole('alert')).toContainText('已停止');
    await preview.click();
    await confirm.click();
    await expect(studio.getByRole('alert')).toContainText('限流');
    await expect(win.getByLabel('画面描述')).toHaveValue(concept);
    await preview.click();
    await confirm.click();
    await expect(win.getByAltText('生成的图像')).toBeVisible();
    await win.screenshot({path:join(shots,'media-still.png'),scale:'css',animations:'disabled'});
    const stored = (await api<Array<{fromIdeas:string[]}>>(win,'GET','/v1/topics/'+id+'/media')).data[0]!;
    expect(stored.fromIdeas).toEqual([topic.ideas.find(i=>i.kind==='visual')!.id]);
    await button('用作视频首帧').click();
    await expect(button('移除首帧')).toBeVisible();
    await button('接入模型或 MCP 工具').click();
    await button('添加服务').click();
    await win.getByLabel('服务名称').fill('本机运镜');
    await win.getByLabel('接入协议').selectOption('mcp');
    await win.getByLabel('服务地址').fill(base + '/mcp');
    await win.getByLabel('MCP 工具名').fill('train_video');
    await win.getByLabel('提示词参数').fill('text');
    await win.getByLabel('时长参数（秒）').fill('duration');
    await win.screenshot({path:join(shots,'media-service.png'),scale:'css',animations:'disabled'});
    await button('保存服务').click();
    await button('选择尾帧').click();
    await win.getByLabel('选择本机图片').setInputFiles({name:'train.png',mimeType:'image/png',buffer:Buffer.from(media.image,'base64')});
    await button('保存并选用').click();
    await win.getByLabel('镜头描述').fill('列车缓缓向右驶去');
    await win.getByLabel('时长（秒）').fill('5');
    // 缩略图已缓存，确认页仍须重新读取并解码本次要发的原图。
    const path = '**/v1/topics/*/media/*';
    for (const status of [404,200]) {
      await win.route(path,route => route.fulfill({ status, contentType:'image/png', body:'invalid-image' }));
      await preview.click();
      await expect(dialog.getByRole('alert')).toContainText(status === 404 ? '无法读取原图' : '无法显示原图');
      await expect(confirm).toBeDisabled();
      await button('返回编辑').click();
      await win.unroute(path);
    }
    const references = '/v1/topics/' + id + '/references';
    const item = (await api<Array<{revision:number}>>(win,'GET',references)).data[0]!;
    expect((await api(win,'PUT',references,{...item,keep:'稍后换过的尾帧'})).status).toBe(200);
    await preview.click();
    await expect(dialog.getByRole('alert')).toContainText('原图已变更或移除');
    await expect(confirm).toBeDisabled();
    await button('返回编辑').click();
    await button('选择尾帧').click();
    await button('参考图 1').click();
    await expect(win.getByLabel('镜头描述')).toHaveValue('列车缓缓向右驶去');
    await preview.click();
    await expect(dialog.locator('img')).toHaveCount(2);
    await expect(confirm).toBeEnabled();
    await expect(dialog).not.toContainText(concept);
    expect(calls.length).toBe(3);
    await win.screenshot({path:join(shots,'media-review.png'),scale:'css',animations:'disabled'});
    await confirm.click();
    const video = win.locator('video[aria-label="生成的视频"]');
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((v:HTMLVideoElement) => v.videoWidth)).toBe(480);
    expect(toolArgs).toEqual([{text:'列车缓缓向右驶去',duration:5,first_frame:expect.stringMatching(/^data:image\/png/),last_frame:expect.stringMatching(/^data:image\/webp/)}]);
    await video.evaluate(async (v:HTMLVideoElement) => { v.muted = true; await v.play(); v.pause(); });
    await win.screenshot({path:join(shots,'media-video.png'),scale:'css',animations:'disabled'});
    const destination = join(dir,'export.webm');
    await app.evaluate(({session},path) => { session.defaultSession.once('will-download',(_e,item) => item.setSavePath(path)); },destination);
    await win.getByRole('link',{name:'下载视频'}).click();
    await expect.poll(() => existsSync(destination) && readFileSync(destination).toString('base64') === media.video).toBe(true);
    await world.selectOption('');
    await expect(video).toHaveCount(0);
    await expect(button('移除尾帧')).toHaveCount(0);
    await world.selectOption(id);
    await expect(video).toBeVisible();
    await expect(win.getByLabel('镜头描述')).toHaveValue('列车缓缓向右驶去');
    await size(app,1080,760,1.8);
    await noHorizontalOverflow(win);
    expect(await studio.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await captureWindow(app,join(shots,'media-small.png'));
    await button('删除作品').click();
    await button('确认删除').click();
    await expect(win.getByAltText('生成的图像')).toBeVisible();
    await button('影像服务').click();
    await button('删除 本机运镜').click();
    await button('确认删除').click();
    await expect(dialog).not.toContainText('本机运镜');
    await button('完成').click();
    await expect(win.getByAltText('生成的图像')).toBeVisible();
    expect(calls.length).toBe(6);
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
  }
});

test('在对话中挑选小说与玩法，草稿按形式分开；没有服务也可以复制提示词',async () => {
  mkdirSync(shots,{recursive:true});
  const app = await launch(mkdtempSync(join(tmpdir(),'wildlit-media-notes-')));
  try {
    const win = await open(app);
    const button = (name:string) => win.getByRole('button',{name,exact:true});
    const dialog = win.getByRole('dialog');
    const scene = '开场是一个候车人，焦点是她刻意隐瞒的目的地。';
    const play = '玩家通过拨动站台上的时刻表来决定行驶方向。';
    const image = '带锈迹的铁制站牌';
    await openMedia(win,[['novel',scene],['game',play],['visual',image]]);
    await expect(win.locator('.ms-stage')).toHaveCount(0);
    await button('视频').click();
    await win.getByLabel('镜头描述').fill('跟着火光走。');
    await button('选取材料').click();
    await dialog.getByRole('checkbox',{name:/候车人/}).check();
    await dialog.getByRole('checkbox',{name:/玩家通过/}).check();
    await expect(dialog.getByRole('checkbox',{name:/铁制站牌/})).not.toBeChecked();
    await win.screenshot({path:join(shots,'media-materials.png'),scale:'css',animations:'disabled'});
    await button('加入描述').click();
    const combined = '跟着火光走。\n'+scene+'\n\n'+play;
    await expect(win.getByLabel('镜头描述')).toHaveValue(combined);
    await expect(button('复制提示词')).toBeVisible();
    await expect(button('预览生成请求')).toHaveCount(0);
    await button('图像').click();
    await expect(win.getByLabel('画面描述')).toHaveValue('');
    await win.getByLabel('画面描述').fill(image);
    await button('视频').click();
    await expect(win.getByLabel('镜头描述')).toHaveValue(combined);
    await win.getByLabel('镜头描述').fill('跟着火光走。');
    await expect(button('解除关联')).toHaveCount(0);
    await button('回到构思稿').click();
    await expect(win.getByRole('region',{name:'构思稿',exact:true})).toBeVisible();
    await button('回到对话').click();
    await button('影像').click();
    await button('图像').click();
    await expect(win.getByLabel('画面描述')).toHaveValue(image);
    await button('视频').click();
    await expect(win.getByLabel('镜头描述')).toHaveValue('跟着火光走。');
  } finally { await app.close(); }
});

test('从影像和设置都能接入服务，Esc 能撤销关闭；离开后恢复镜头草稿',async () => {
  const app = await launch(mkdtempSync(join(tmpdir(),'wildlit-service-config-')));
  try {
    const win = await open(app);
    const button = (name:string) => win.getByRole('button',{name,exact:true});
    const dialog = win.getByRole('dialog');
    await openMedia(win);
    await button('影像服务').click();
    await expect(dialog).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(button('影像服务')).toBeFocused();
    await button('视频').click();
    await win.getByLabel('镜头描述').fill('从地面看见星空');
    await button('数据与设置').click();
    const setup = win.getByRole('button',{name:/图像与视频服务/});
    await setup.click();
    await button('添加服务').click();
    await win.getByLabel('服务名称').fill('本地处理');
    await win.keyboard.press('Escape');
    await expect(button('继续编辑')).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(win.getByLabel('服务名称')).toHaveValue('本地处理');
    await button('取消').click();
    await button('放弃更改').click();
    await button('完成').click();
    await expect(setup).toBeFocused();
    await setup.click();
    await button('添加服务').click();
    await win.getByLabel('服务名称').fill('本机画面');
    await win.getByLabel('模型 ID').fill('synthetic');
    await win.getByLabel('服务地址').fill('http://127.0.0.1:8080/v1');
    await button('保存服务').click();
    await expect(setup).toBeFocused();
    await button('后退').click();
    await expect(win.getByLabel('镜头描述')).toHaveValue('从地面看见星空');
    await button('影像服务').click();
    await expect(dialog).toContainText('本机画面');
    await win.keyboard.press('Escape');
    await expect(button('影像服务')).toBeFocused();
  } finally { await app.close(); }
});
