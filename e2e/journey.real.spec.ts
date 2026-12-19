import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { launch, open, repoRoot, shots, size } from './helpers';

const { findDevModel,readAllPresets } = require(join(repoRoot,'packages/server/dist/presets')) as typeof import('../packages/server/src/presets');
const model = findDevModel(process.env.INKFRAME_CONFIG_DIR || '');
test.use({ trace:'off', screenshot:'off', video:'off' });
test.skip(!process.env.INKFRAME_CONFIG_DIR || !process.env.INKFRAME_REAL_MODEL || !model || model.presetKey !== process.env.INKFRAME_REAL_PRESET, '仅使用明确指定且可用的供应商与模型');

test('从阅读想象到分镜，回到来处分岔，导出另一个玩法', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wildlit-journey-'));
  mkdirSync(shots,{recursive:true});
  let app:Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const { modelId, presetKey }=model!;
    const preset=readAllPresets(process.env.INKFRAME_CONFIG_DIR!).find(p=>p.key===presetKey);
    if (!preset?.models.some(m=>m.id===modelId)) throw new Error('指定的预设中找不到此模型');
    // 保留供应商声明的协议和请求头。测试进程仅读取隔离目录里这一项配置。
    writeFileSync(join(dir,'models.json'),JSON.stringify({
      presets:[preset],keys:{[presetKey]:model!.apiKey},default:presetKey+'/'+modelId,
    }),{mode:0o600});
    const executablePath=join(repoRoot,'release/wildlit-preview',process.arch==='arm64'?'mac-arm64':'mac','WildlitPreview.app/Contents/MacOS/WildlitPreview');
    app=process.env.WILDLIT_TEST_MAC_PREVIEW==='1'
      ? await electron.launch({executablePath,env:{...process.env,INKFRAME_USER_DATA:join(dir,'profile'),
          INKFRAME_DATA_DIR:join(dir,'workspace'),INKFRAME_CONFIG_DIR:dir}})
      : await launch(dir,{ INKFRAME_CONFIG_DIR:dir });
    const win=await open(app);
    const input=win.getByLabel('写下想法',{exact:true});
    const button=(name:string)=>win.getByRole('button',{name,exact:true});
    await expect(input).toBeVisible();
    await size(app,1280,820);
    const ask=async(message:string,n:number)=>{
      await input.fill(message);
      await button('发送').click();
      const replies=win.locator('[data-speaker=ai]');
      await expect(replies.nth(n-1).or(win.locator('.studio-alert')).first()).toBeVisible({timeout:110000});
      if (await win.locator('.studio-alert').isVisible()) {
        await win.screenshot({path:join(shots,'wildlit-failed.png'),scale:'css'});
        throw new Error('模型未完成这一轮，请检查界面错误提示');
      }
      await expect(replies).toHaveCount(n);
      await expect(button('停止')).toHaveCount(0);
      return replies.last().innerText();
    };
    await expect(input).toBeVisible();
    await expect(win.getByText(modelId,{exact:true}).first()).toBeVisible();
    const shot=(name:string)=>win.screenshot({path:join(shots,name+'.png'),scale:'css'});
    await shot('wildlit-desk');
    const first=await ask('刚读到一段旧车站的描写，书里只写了雨停了。我脑子里却有个人在收一把干伞。说不清为什么会记得这个。',1);
    expect(first).toContain('伞');
    await shot('wildlit-talk');
    await button('展开构思').click();
    await shot('wildlit-guide');
    await button('视频构思').click();
    await expect(button('构思稿')).toBeVisible();
    const second=await ask('让那把伞一直是干的，别点破。请给我一个九秒、三个镜头的分镜，每镜标明秒数、景别、机位和动作。',2);
    expect(second).toContain('伞');
    expect(second).toMatch(/近景|特写|远景|全景|中景/);
    await shot('wildlit-shots');
    await button('留到构思稿').last().click();
    await button('保留并查看').click();
    await expect(win.getByRole('dialog')).toHaveCount(0);
    await expect(win.locator('#studio-input')).toHaveCount(0);
    await expect(win.getByText(/干伞|伞/).first()).toBeVisible();
    await expect(button('复制镜头提示词')).toHaveCount(3);
    await expect(win.getByText('合计 9 秒')).toBeVisible();
    await shot('wildlit-draft');
    await button('灵感脉络').click();
    await expect(win.getByTestId('trails')).toBeVisible();
    await expect(win.getByText(/旧车站/).last()).toBeVisible();
    await shot('wildlit-trail');

    // 从原始对话分岔。新路可以直接用自然语言提出需求，无需切换方向。
    await button('从这里分岔').first().click();
    await win.getByLabel('分支名称').fill('失物招领');
    await button('沿新分支继续').click();
    await expect(win.getByLabel('讨论范围')).toHaveValue('失物招领');
    await expect(win.locator('[data-speaker=ai]')).toHaveCount(1);
    await expect(win.getByText('让那把伞一直是干的',{exact:false})).toHaveCount(0);
    const game=await ask('请把这把干伞做成一个游戏。玩家是失物招领员，能做的只有收下或退回，给一条能试玩的规则，说明操作、代价和即时反馈。',2);
    expect(game).toContain('伞');
    expect(game).toMatch(/退回|收下/);
    await button('留到构思稿').last().click();
    await button('保留并查看').click();
    const review=win.getByRole('region',{name:'游戏清单'});
    await expect(review).toContainText('伞');
    const file=join(dir,'lost-and-found.json');
    await app.evaluate(({BrowserWindow},out)=>{
      BrowserWindow.getAllWindows()[0]!.webContents.session.once('will-download',(_event,item)=>item.setSavePath(out));
    },file);
    await button('导出所列 1 条').click();
    await expect.poll(()=>existsSync(file)).toBe(true);
    const materials=readFileSync(file,'utf8');
    expect(JSON.parse(materials)).toMatchObject({materials:[{template:'玩法'}]});
    expect(materials).not.toMatch(/九秒|逐镜|x-opencode-session|apiKey/);
    await shot('wildlit-game-path');
    await button('灵感脉络').click();
    await expect(win.getByLabel('分支路径')).toContainText('失物招领');
    await shot('wildlit-paths');
  } finally {
    await app?.close().catch(()=>undefined);
    rmSync(dir,{recursive:true,force:true});
  }
});
