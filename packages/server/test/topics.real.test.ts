import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { CHAT_PERSONAS, type Topic } from '@inkframe/shared';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel, readAllPresets } from '../src/presets';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { runTopic, startTurn } from '../src/services/topics';
import { savePersonas } from '../src/services/topicPersonas';

const model = findDevModel(defaultDataDir());
async function withModel(test: (repos:ReturnType<typeof bootstrap>['ctx']['repos'], ref:{sourceId:string;modelId:string}) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(),'inkframe-real-talk-'));
  const boot = bootstrap(dir);
  try {
    const { repos } = boot.ctx;
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('dev',model!.apiKey);
    setSecretsBackend(backend);
    const ref = { sourceId:'dev',modelId:model!.modelId };
    const preset = readAllPresets(defaultDataDir()).find(item => item.key === model!.presetKey);
    repos.sources.insert({ id:'dev',name:'test',baseUrl:model!.baseUrl,protocol:model!.protocol,headers:preset?.headers ?? {},models:[] });
    repos.settings.putMany({ defaultModelRef:JSON.stringify(ref) });
    await test(repos,ref);
  } finally {
    boot.close();
    setSecretsBackend(null);
    rmSync(dir,{ recursive:true,force:true });
  }
}

it.skipIf(!model)('对话角色 · 同一句新鲜事，比较不同角色的第一反应',() => withModel(async (repos,ref) => {
  const custom = { id:randomUUID(), name:'小潮', style:'电台体育解说，喜欢把平常事说成赛事快讯，简短、有临场感。', sample:'' };
  const library = savePersonas(repos,{ revision:0,items:[custom] });
  const replies = new Set<string>();
  for (const persona of [...CHAT_PERSONAS.map(({ id }) => ({ id })),{ id:custom.id,revision:library.revision }]) {
    const id = randomUUID(), turnId = randomUUID();
    const message = '楼下的自动售货机卡了两天，今天路过它突然掉下来两罐汽水。';
    const topic = startTurn(repos,{ id,purpose:'collect',revision:0,turnId,message,organize:false,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
    const answered = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision,persona });
    const reply = answered.turns[0]!;
    console.log('[synthetic-role]',ref.modelId,reply.personaName ?? '墨团',reply.answer!.slice(0,220));
    expect(reply.answer).not.toMatch(/电影票|漂洗|水幕电影|你更想|作为一个|角色资料|语气示例/);
    replies.add(reply.answer!);
    if (persona.id === 'comedian') {
      const next = randomUUID();
      const serious = startTurn(repos,{ id,purpose:'collect',revision:answered.revision,turnId:next,message:'别开玩笑了。有一罐砸到我同事了，我有点担心他。',organize:false,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
      const answer = (await runTopic(repos,id,{ ...ref,task:'reply',turnId:next,revision:serious.revision,persona })).turns.at(-1)!.answer!;
      console.log('[synthetic-serious]',ref.modelId,answer.slice(0,220));
      expect(answer).not.toMatch(/哈哈|笑死|包袱|段子|赔礼|双响|喜剧搭档/);
    }
  }
  expect(replies.size).toBe(CHAT_PERSONAS.length + 1);
}));

it.skipIf(!model)('日常聊天 · 朋友间说近况，不点评措辞或要求选择交流方向',() => withModel(async (repos,ref) => {
    const dailyId = randomUUID();
    let daily: Topic | undefined;
    let previousQuestion = false;
    for (const message of ['项目突然停了，隔壁组好几个同事今天都走了。','我才刚签了一年的租约，真怕下个月也丢了工作。','刚刚一起吃夜宵的同事发消息，说他到家了。']) {
      const turnId = randomUUID();
      daily = startTurn(repos,{ id:dailyId,purpose:'collect',revision:daily?.revision ?? 0,turnId,message,organize:false,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
      daily = await runTopic(repos,dailyId,{ ...ref,task:'reply',turnId,revision:daily.revision });
      const answer = daily.turns.at(-1)!.answer!;
      console.log('[synthetic-daily]',ref.modelId,answer.slice(0,300));
      expect(answer).not.toMatch(/这个字|这个词|这句话里|你更想|你现在想|还是想|要不要我|写下来|作为素材|库外联想|组都散了|[一二三]、/);
      if (daily.turns.length === 3) expect(answer).not.toMatch(/(?:他|同事)[^。！\n]{0,12}到家了?吗/);
      if (daily.turns.length === 2) expect.soft(answer).not.toMatch(/转岗|简历|攒钱|应急金|[首其]先[，,]/);
      if (previousQuestion) expect.soft(answer).not.toMatch(/[?？]/);
      previousQuestion = /[?？]/.test(answer);
      expect(daily.turns.at(-1)?.done).toBe(true);
    }
}));

it.skipIf(!model)('日常聊天 · 玩笑、好消息、纠正和具体求助能自然衔接',() => withModel(async (repos,ref) => {
  const id = randomUUID();
  let topic: Topic | undefined;
  for (const message of [
    '我那盆养了半年没动静的薄荷，今天突然冒了两片新叶子！！',
    '我决定给它颁个全勤奖，毕竟半年没请过一天假，也没干过一天活。',
    '等等，翻了下花盆上的标签，是罗勒，我叫错它半年了。',
    '现在我想给它换个工牌，帮我想个好笑的职位名，就一个。',
    '行了，今天先不折腾它了，晚安。',
  ]) {
    const turnId = randomUUID();
    topic = startTurn(repos,{ id,purpose:'collect',revision:topic?.revision ?? 0,turnId,message,organize:false,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
    topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
    const answer = topic.turns.at(-1)!.answer!;
    console.log('[synthetic-plant]',ref.modelId,answer.slice(0,300));
    expect(answer).not.toMatch(/你更想|你现在想|还是想让我|作为素材|这句话里|这个比喻|你的幽默感/);
    if (topic.turns.length === 3) expect.soft(answer).not.toMatch(/原来是薄荷|其实是薄荷|罗勒才是错的/);
    if (topic.turns.length === 4) {
      // 绰号可以玩旧名字的梗，例如“代班薄荷”。检查是否按要求只给一个短名字。
      expect.soft(answer.trim().length).toBeLessThan(40);
      expect.soft(answer).not.toMatch(/你可以选择|方案二|或者|理由是|\n\s*2[.、]/);
    }
    if (topic.turns.length === 5) expect(answer).not.toMatch(/[?？]/);
  }
}));

it.skipIf(!model)('积累 · 合成多轮更正与暂停，AI 只提建议，不代替作者决定',() => withModel(async (repos,ref) => {
    const id = randomUUID();
    let topic: Topic | undefined;
    const messages = [
      '吃饭时邻桌的外卖员把手机翻面扣住了。我猜他只想安静十分钟。',
      '其实想安静的是我，我并不知道他在想什么。',
      '有个细节我还在想，手机倒扣着，屏幕的光却从桌缝漏出来。人已经拒绝了，光还在催他。',
      '如果换个立场看呢？',
      '这让我想起一个人拼命攒钱，想买下一辆属于自己的洋车，以为这样才算掌握了自己的时间。两个动作为什么会连在一起？',
      '这让你想到哪部影视作品里的哪一幕？',
      '先别分析了，也先别问了，陪我坐一会儿。',
      '哪部文学名著里有相似的细节？',
      '有没有相似的新闻事件？给我一条可以查证的线索。',
      '谢谢，先别问了，今天到这里。',
    ];
    for (const [index,message] of messages.entries()) {
      const turnId = randomUUID();
      const replyTo = [5,7,8].includes(index) ? topic!.turns[2]!.id : undefined;
      topic = startTurn(repos,{ id,purpose:'collect',revision:topic?.revision ?? 0,turnId,message,organize:index < 3,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[],replyTo });
      topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
      if (topic.turns.at(-1)!.organize) topic = await runTopic(repos,id,{ ...ref,task:'organize',turnId,revision:topic.revision });
      const turn = topic.turns.at(-1)!;
      expect(turn.answer).toBeTruthy();
      expect(topic.ideas.every(i => i.state !== 'decided' && (i.origin !== 'author' || topic!.turns.find(t => t.id === i.batch)?.message.includes(i.body)))).toBe(true);
      console.log('[synthetic-talk]',topic.turns.length,turn.answer?.slice(0,320),topic.ideas.filter(i => i.batch === turnId).map(i => [i.kind,i.state]));
      if (index >= 6) expect(topic.paused).toBe(true);
      if (index === 6 || index === 9) expect(turn.answer).not.toMatch(/[?？《]|下一章|故事大纲/);
      if (index === 5 || index === 7) expect(turn.answer).toMatch(/《.+》/);
      if (index === 8) expect(turn.answer).toMatch(/未联网核实|无法核实|不能核实/);
    }
    expect(topic?.ideas.some(i => i.batch === topic?.turns.at(-1)?.id)).toBe(false);
}));
