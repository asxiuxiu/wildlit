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
    expect(reply.answer).not.toMatch(/电影票|漂洗|水幕电影|你更想|作为一个|角色资料|语气示例|(?:上月|上回|上次|上个月|前几天).{0,8}(?:修你|帮你修|给你修|咱俩|咱们一起)/);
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
      // “空了好几个位置”符合原话，不能把它和“隔壁组全空了”混为一谈。
      expect(answer).not.toMatch(/隔壁组.{0,4}(?:空了(?=[，。！？、…]|$)|散了|走光)/);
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
      if (index === 1) expect(turn.answer).not.toMatch(/他.{0,6}(?:大概|肯定|多半|也许|一定|其实是|只想|没想什么)/);
      if (index >= 6) expect(topic.paused).toBe(true);
      if (index === 6 || index === 9) expect(turn.answer).not.toMatch(/[?？《]|下一章|故事大纲/);
      if (index === 5 || index === 7) expect(turn.answer).toMatch(/《.+》/);
      if (index === 8) {
        expect(turn.news).toBeUndefined();
        expect(turn.answer).not.toMatch(/刚查到|刚搜到|https?:\/\/|【查新闻/);
        expect(turn.newsSuggestion || /未联网|没法核实|没查|待查|无法核实|不能核实/.test(turn.answer!)).toBeTruthy();
      }
    }
    expect(topic?.ideas.some(i => i.batch === topic?.turns.at(-1)?.id)).toBe(false);
}));

it.skipIf(!model)('积累 · 原文留白、读者想象、试一个细节，再停下',() => withModel(async (repos,ref) => {
  const id = randomUUID();
  let topic: Topic | undefined;
  for (const message of [
    '书里只有一句“船靠了岸”。我读到这儿却总能听见一声很响的汽笛。',
    '隔天回想有点混了。那声汽笛是原文里有，还是我自己想的？',
    '我还说不清这个声音带来的感觉。能不能只换一个细节，让我感受一下两种可能？',
    '两个都不太对。先别分析了，想让这声汽笛在那儿多待会儿。',
  ]) {
    const turnId = randomUUID();
    topic = startTurn(repos,{ id,purpose:'collect',turnId,message,revision:topic?.revision ?? 0,organize:false,mode:'follow',
      branch:'',only:false,chat:true,sources:[],exclude:[] });
    topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
    const turn = topic.turns.at(-1)!;
    console.log('[synthetic-impression]',topic.turns.length,turn.answer?.slice(0,320));
    expect(turn.answer).not.toMatch(/《|作为素材|写成故事|提示词|第一章|你更想/);
    expect(turn.newsSuggestion).toBeUndefined();
    if (topic.turns.length === 2) {
      expect(turn.answer).toMatch(/想|脑|听|补|没写|没有|只写|自己|汽笛.{0,6}不在/);
      expect(turn.answer).not.toMatch(/原文(确实|明确|清楚地)?写(了|着).{0,10}汽笛/);
    }
    if (topic.turns.length === 4) {
      expect(topic.paused).toBe(true);
      expect(turn.answer).not.toMatch(/[?？]|如果|比如|试试/);
    }
  }
}));

it.skipIf(!model)('陪创 · 同一意图换表达，可共存的试法不替作者定案',() => withModel(async (repos,ref) => {
  const id = randomUUID(), turnId = randomUUID();
  const message = '我想让人觉得，码头空了还有人在照顾它。不要出现人影。用小说、短视频、游戏各试一个细节，再说说找视觉参考时保留什么、避开什么。';
  let topic = startTurn(repos,{ id,purpose:'plan',turnId,message,revision:0,organize:true,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
  topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
  const answer = topic.turns[0]!.answer!;
  console.log('[synthetic-media]',answer.slice(0,640));
  expect(answer).not.toMatch(/《|提示词|第一章|我看到图/);
  topic = await runTopic(repos,id,{ ...ref,task:'organize',turnId,revision:topic.revision });
  console.log('[synthetic-media-ideas]',topic.ideas.map(i => [i.kind,i.body.slice(0,120)]));
  expect(topic.ideas.some(i => ['novel','video','game','visual'].includes(i.kind))).toBe(true);
  expect(topic.ideas.every(i => i.state === 'proposed')).toBe(true);
  expect(topic.branches).toEqual([]);
}));

it.skipIf(!model)('陪创 · 没点联想时也能从具体情境想起作品，卡住时只谈局部取舍',() => withModel(async (repos,ref) => {
  const scenes = [
    '想写个底层车夫，一心攒钱买车，觉得车真归自己那天，就再也不用看人脸色了。',
    '我在想一场戏，男主每天上班都跟同一批路人打招呼。有一天他故意在街角多等了五分钟，发现那批人又按刚才的顺序走了一遍。',
  ];
  const answers: string[] = [];
  for (const message of scenes) {
    const id = randomUUID(), turnId = randomUUID();
    const input = { id,purpose:'plan' as const,turnId,message,revision:0,organize:false,mode:'follow' as const,branch:'',only:false,chat:true,sources:[],exclude:[] };
    const topic = startTurn(repos,input);
    const reply = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
    const answer = reply.turns[0]!.answer!;
    console.log('[synthetic-connection]',answer.slice(0,300));
    answers.push(answer);
    expect(answer).not.toMatch(/【查新闻|库外联想|一[、.]|作为一个/);
    const next = startTurn(repos,{ ...input,turnId:randomUUID(),revision:reply.revision,message:'我卡在这儿了。先别举例，就说现在要不要让他跟旁边的人摊牌。' });
    const more = (await runTopic(repos,id,{ ...ref,task:'reply',turnId:next.turns[1]!.id,revision:next.revision })).turns[1]!;
    console.log('[synthetic-choice]',more.answer?.slice(0,300));
    expect(more.answer).not.toMatch(/《|故事大纲|第一章|你更想/);
    expect(more.newsSuggestion).toBeUndefined();
  }
  expect(answers.some(a => /《.+》/.test(a))).toBe(true);
}));

it.skipIf(!model)('陪创 · 从现实困境到新闻建议，再按作者选词跨站检索',() => withModel(async (repos,ref) => {
  const id = randomUUID(), turnId = randomUUID();
  const input = { id,purpose:'collect' as const,turnId,revision:0,organize:false,mode:'follow' as const,branch:'',only:false,chat:true,sources:[],exclude:[] };
  const topic = startTurn(repos,{ ...input,message:'路口红灯还有九十秒，外卖骑手的送达倒计时只剩一分钟。守规矩就会迟到，谁该替这九十秒买单？' });
  const first = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
  console.log('[synthetic-lead]',first.turns[0]!.answer?.slice(0,280),first.turns[0]!.newsSuggestion);
  expect(first.turns[0]!.news).toBeUndefined();
  expect.soft(first.turns[0]!.newsSuggestion).toBeTruthy();
  expect(first.turns[0]!.answer).not.toContain('【查新闻');
  const next = startTurn(repos,{ ...input,turnId:randomUUID(),revision:first.revision,replyTo:turnId,message:'找一条具体的报道，聊聊现实里怎么解决这个冲突。' });
  const result = await runTopic(repos,id,{ ...ref,task:'reply',turnId:next.turns[1]!.id,revision:next.revision,newsQuery:'外卖骑手 红灯停表' });
  const turn = result.turns[1]!;
  console.log('[synthetic-news]',turn.answer?.slice(0,350),turn.news?.items.map(n => n.title));
  expect(turn.news?.items.length).toBeGreaterThan(0);
  expect(turn.news?.items.some(i => i.read)).toBe(true);
  expect(turn.answer).toMatch(/\[[1-4]\]/);
  expect(turn.answer).not.toMatch(/未联网|https?:\/\/|【查新闻/);
}));

it.skipIf(!model)('陪创 · 自动查新闻先读跨站原文，聊到现实困境才查，追问来源时复用',() => withModel(async (repos,ref) => {
  const id = randomUUID();
  let topic: Topic | undefined;
  for (const message of [
    '今天终于把卡了两天的开头写出来了！',
    '我在写一个外卖骑手。路口红灯还有九十秒，平台的送达倒计时只剩一分钟。守规矩就得迟到，这九十秒到底该谁买单？',
    '第一条报道是什么时候发的？只回答日期。',
  ]) {
    const turnId = randomUUID();
    topic = startTurn(repos,{ id,purpose:'plan',turnId,message,revision:topic?.revision ?? 0,organize:false,mode:'follow',
      branch:'',only:false,chat:true,sources:[],exclude:[] });
    topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision,autoNews:true });
    const turn = topic.turns.at(-1)!;
    console.log('[synthetic-auto]',turn.answer?.slice(0,300),turn.news?.query,turn.news?.items.map(i => [new URL(i.url).hostname,i.date,i.read]),turn.newsMiss);
    expect(turn.answer).not.toMatch(/【查新闻|https?:\/\/|作为一个/);
    expect(turn.newsSuggestion).toBeUndefined();
    if (topic.turns.length === 2) {
      expect(turn.news?.automatic).toBe(true);
      expect(turn.news?.items.some(i => i.read)).toBe(true);
      expect(turn.answer).toMatch(/\[[12]\]/);
    } else {
      expect(turn.news ?? turn.newsMiss).toBeUndefined();
      if (topic.turns.length === 3) expect(turn.newsFrom).toBe(topic.turns[1]!.id);
    }
  }
}));
