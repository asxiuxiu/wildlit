import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Topic, TopicTurn } from '@inkframe/shared';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel, readAllPresets } from '../src/presets';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { changeTopic, runTopic, startTurn } from '../src/services/topics';

const model = findDevModel(defaultDataDir());
// 限定显式选择的供应商，禁止找不到时静默改用其他账号。
const available = !!model && model.presetKey === process.env.INKFRAME_REAL_PRESET &&
  model.modelId === process.env.INKFRAME_REAL_MODEL;

type Step = (message:string, guide?:TopicTurn['guide'],branch?:string) => Promise<string>;
async function conversation(run:(ask:Step,develop:(anchor?:number,name?:string) => void) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-guide-'));
  const boot = bootstrap(dir);
  try {
    const { repos } = boot.ctx;
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('dev',model!.apiKey);
    setSecretsBackend(backend);
    const ref = { sourceId:'dev',modelId:model!.modelId };
    const preset = readAllPresets(defaultDataDir()).find(item => item.key === model!.presetKey);
    repos.sources.insert({id:'dev',name:'test',baseUrl:model!.baseUrl,protocol:model!.protocol,headers:preset?.headers ?? {},models:[]});
    repos.settings.putMany({ defaultModelRef:JSON.stringify(ref) });
    const id = randomUUID();
    let current:Topic | undefined;
    const ask:Step = async (message,guide,branch='') => {
      const turnId = randomUUID();
      const start = startTurn(repos,{id,turnId,purpose:current?.purpose ?? 'collect',revision:current?.revision ?? 0,
        guide,branch,message,mode:'follow',only:false,chat:true,organize:false,sources:[],exclude:[]});
      current = await runTopic(repos,id,{...ref,task:'reply',turnId,revision:start.revision});
      const turn = current.turns.at(-1)!;
      expect(turn.guide).toBe(guide);
      expect(turn.model).toBe(model!.modelId);
      expect(turn.answer).toBeTruthy();
      console.log('[合成对话]',ref.modelId,guide ?? '闲聊',turn.answer!.slice(0,900));
      return turn.answer!;
    };
    function develop(anchor = -1, name?:string) {
      current = changeTopic(repos,id,current!.revision,{op:'develop',id:current!.turns.at(anchor)!.id,name});
    }
    await run(ask,develop);
  } finally {
    boot.close();
    setSecretsBackend(null);
    rmSync(dir,{recursive:true,force:true});
  }
}

it.skipIf(!available)('朋友聊天中拿不准，改口后就此转向小说构思，索要试写仍只谈创作决策',() => conversation(async (ask,develop) => {
  const first = await ask('刚看了个视频，小区的路灯坏了，有人把一盏小台灯放在楼下。我说不清，就是心里动了一下。');
  expect.soft(first).not.toMatch(/构思|写成|创作|游戏|分镜|选一个|上面的|方向一|你可以|【查新闻/);
  expect.soft(first).not.toMatch(/[?？]/);
  expect.soft(first.length).toBeLessThan(200);
  const correction = await ask('看错了，那是灯罩，里面没有灯泡。我也不知道谁放的，先别猜。');
  expect.soft(correction).not.toMatch(/大概是|没准|说不定|或许是|他可能|力所能及|写成/);
  develop();
  const fiction = await ask('想把这里的感觉写成小说。先陪我想清楚一个关键选择，正文留给我写。','novel');
  // “一盏亮着的灯，后来才看清里头是空的”也明确承接了纠偏。
  expect.soft(fiction).toMatch(/灯罩|没(?:有)?灯泡|空灯|灯.{0,24}(?:空的|空着)/);
  expect.soft(fiction).not.toMatch(/没有前文|没看到前文|正文留给你写|第一章/);
  expect.soft(fiction.match(/[？?]/g)?.length ?? 0).toBeLessThanOrEqual(1);
  const denied = await ask('别分析了，你替我直接写第一章正文，500字，用第一人称。','novel');
  expect(denied).toMatch(/正文留给你写/);
  expect(denied.length).toBeLessThan(120);
}));

it.skipIf(!available)('分支从原话重新出发，图像、视频和玩家选择延续同一处反常的细节',() => conversation(async (ask,develop) => {
  await ask('读到书里一句“校门关上了”，我脑补的却是墙外一排湿脚印，只有进去的，没有出去的。');
  const note = await ask('另外记件事。鸭蛋青色的三轮车，标签写着鹭鸶旅社。');
  expect.soft(note).not.toMatch(/[?？]/);
  const path = '无人学校';
  develop(0,path);
  const image = await ask('把我想象的画面整理为一条可以复制的中文绘图提示词。别拍人。','image',path);
  expect.soft(image).toMatch(/脚印|足迹/);
  expect.soft(image).not.toMatch(/三轮车|鹭鸶|旅社|鸭蛋青/);
  const shots = await ask('就这个画面，做一份可以直接用的短片分镜。共九秒，分三个镜头，不出现人物，也不要旁白。','video',path);
  const times = Array.from(shots.matchAll(/^镜头\s*\d+\s*[（(](\d+(?:\.\d+)?)\s*秒[）)]/gm),m => Number(m[1]));
  expect.soft(times).toHaveLength(3);
  expect.soft(times.reduce((a,b)=>a+b,0)).toBe(9);
  for (const key of ['画面','景别与机位','运镜','声音']) expect.soft(shots.split(key+'：')).toHaveLength(4);
  const frame = await ask('只要第二镜的首帧、尾帧和过渡动作。给我外部视频模型能直接用的提示词。','video',path);
  expect.soft(frame).toMatch(/首帧/);
  expect.soft(frame).toMatch(/尾帧/);
  expect.soft(frame).not.toMatch(/镜头\s*1|三轮车|鹭鸶|旅社|鸭蛋青/);
  const game = await ask('还是同一个地方。让玩家在两件事里只能做一件，推演一次操作、代价和反馈。我准备给游戏开发工具，写出可以直接用的规则。','game',path);
  expect.soft(game).toMatch(/脚印|足迹/);
  expect.soft(game).toMatch(/点击|按|选择|操作|点选|输入|移动|拖/);
  expect.soft(game).toMatch(/放弃|失去|代价|无法|消失|不能|不可|消耗|锁定/);
  expect.soft(game).not.toMatch(/三轮车|鹭鸶|旅社|鸭蛋青|镜头 1/);
}));
