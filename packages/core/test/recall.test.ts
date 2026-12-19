import { describe, expect, it } from 'vitest';
import { TopicPreviewSchema, TopicSchema, type Idea, type Topic, type TopicMemory, type TopicTurn } from '@inkframe/shared';
import { recallableTurnIds, recallCandidates, recallEntries, recallIntent, recallTerms, scrubTopic, topicContext } from '../src';

const randomUUID = () => crypto.randomUUID();
const turn = (message:string, extras:Partial<TopicTurn> = {}):TopicTurn => ({
  id:randomUUID(), at:'2026-04-12T15:00:00Z', message, answer:'这是模型的猜想，不能当作我的原话。',
  mode:'follow', branch:'', sources:[], only:false, exclude:[], organize:false,
  excluded:false, chat:true, done:true, correction:false, ...extras,
});
const topic = (...turns:TopicTurn[]):Topic => ({
  id:randomUUID(), updatedAt:'2026-04-12T15:00:00Z', title:'不应发送的私人标题', purpose:'collect',
  revision:1, turns, archived:false, paused:false, versions:[], branches:[], question:'', ideas:[], ties:[],
});
const memory = (...topics:Topic[]):TopicMemory => ({
  recall:topics.map(t => t.id), enabled:false, home:false, allowed:[], hidden:[],
});
const card = (t:TopicTurn, extras:Partial<Idea> = {}):Idea => ({
  id:randomUUID(), turns:[t.id], batch:t.id, body:'卡片内容不能当作聊天原话', origin:'author', kind:'quote',
  touched:true, check:false, state:'kept', branch:'', time:'', ...extras,
});
const reference = (t:Topic) => ({ topicId:t.id, turnId:t.turns[0]!.id });
function candidates(old:Topic[], current:Topic, config = memory(...old)) {
  const last = current.turns.at(-1)!;
  const context = topicContext(current,last);
  const recalled = recallCandidates(old,config,current,last,context);
  return TopicPreviewSchema.parse({ ...context,recalled }).recalled!;
}
const now = (extras:Partial<TopicTurn> = {}) => topic(turn('以前的信封都留着邮戳。',{ recall:true,answer:undefined,...extras }));

describe('允许回想的旧话',() => {
  it('只发送在两次许可交集内的用户原话，撤回后不再出现，旧版本机联想不代表授权',() => {
    const old = topic(turn('后来我又走到那家旧邮局，买了带邮戳的信封。'));
    old.ideas.push(card(old.turns[0]!));
    const other = topic(turn('不能发送的信封和邮戳。'));
    const local = { enabled:true, home:true, allowed:[old.id], hidden:[] };
    expect(candidates([old],now(),local)).toEqual([]);
    expect(candidates([old],now({ recall:undefined }))).toEqual([]);
    const current = now();
    current.turns.unshift(turn('本话题里自己的旧消息。'));
    const config = memory(old,current);
    expect(candidates([current,old,other],current,config)).toEqual([{ ...reference(old),message:old.turns[0]!.message }]);
    expect(candidates([other],current,config)).toEqual([]);
    expect(candidates([old],current,memory())).toEqual([]);
  });

  it('当前范围受限、来源受限或已归档时都不取，含一次性资料的整轮不入选',() => {
    const old = topic(turn('有时会把信封和邮戳分开放。'));
    expect(candidates([old],now())).toHaveLength(1);
    const restrictions:Partial<TopicTurn>[] = [
      { mode:'quiet' }, { mode:'listen' }, { branch:'岔路' }, { only:true }, { from:randomUUID() },
      { exclude:[randomUUID()] }, { focus:randomUUID() }, { replyTo:randomUUID() },
      { sources:[{ kind:'topic',id:randomUUID(),item:randomUUID(),stamp:'1',title:'来源',attribution:'用户',excerpt:'只给一次' }] },
      { excluded:true }, { cleared:true }, { guide:'novel' }, { studioNote:true }, { correction:true },
      { message:'帮我做游戏机制' },
    ];
    for (const change of restrictions) {
      expect(candidates([old],now(change))).toEqual([]);
      expect(candidates([topic(turn(old.turns[0]!.message,change))],now())).toEqual([]);
    }
    for (const change of [{ archived:true }, { paused:true }, { purpose:'plan' as const }]) {
      expect(candidates([{ ...old,...change }],now())).toEqual([]);
      expect(candidates([old],{ ...now(),...change })).toEqual([]);
    }
  });

  it('屏蔽旧结论、隐藏卡、标错卡与待复核卡，保留后续独立原话',() => {
    const old = topic(...Array.from({ length:9 },(_,i) => turn('这是第' + i + '次独立的记述。')));
    old.turns[1]!.correction = true;
    old.ideas = [
      card(old.turns[2]!,{ check:true }), card(old.turns[3]!,{ state:'wrong' }),
      card(old.turns[4]!,{ blocked:true }), card(old.turns[5]!), card(old.turns[6]!,{ state:'parked' }),
    ];
    old.versions = [{ at:old.updatedAt,reason:'恢复前',revision:0,ideas:[card(old.turns[7]!,{ blocked:true })],ties:[] }];
    const config = memory(old);
    config.hidden = [old.ideas[3]!.id];
    const current = now({ message:'上回那次独立的记述是什么？' });
    expect(candidates([old],current,config).map(c => c.turnId)).toEqual([old.turns[8]!.id]);
    expect([...recallEntries(old,new Set(config.hidden))].map(c => c.t.id)).toEqual([old.turns[8]!.id]);
    expect(recallableTurnIds(old,config)).toEqual(new Set([old.turns[8]!.id]));
  });

  it('既能当场拒绝跨话题，也能事后撤回，复核不因冷却漏掉允许的原话',() => {
    const old = topic(turn('以前我常在公园里把信封和邮戳分开放。'));
    const config = memory(old);
    const current = now();
    current.turns.unshift(turn('想到以前说过的一段话。',{ recalled:[reference(old)] }));
    expect(candidates([old],current)).toEqual([]);
    expect(recallableTurnIds(old,config)).toEqual(new Set([old.turns[0]!.id]));
    expect(recallableTurnIds(old,memory()).size).toBe(0);
    expect(candidates([old],now({ message:'信封和邮戳，这回不要跨话题联想。' }))).toEqual([]);
    old.turns.push(turn('这件事别在其他对话里提。'));
    expect(candidates([old],now())).toEqual([]);
    expect(recallableTurnIds(old,config).size).toBe(0);
  });

  it('整条过长的原话不截取，跳过简短应答、未发送成功、新闻和其他话题的回想',() => {
    const limit = '落叶打在窗上'.repeat(50);
    const old = topic(turn('嗯。'),turn('哈哈哈哈哈哈哈哈。'),turn('这条是没等到回复的。',{ answer:undefined }),
      turn(limit+'啊'),turn('这条会牵涉到另一段经历。',{ recalled:[reference(now())] }),
      turn('查询外部资料得来的信息。',{ newsFrom:randomUUID() }),turn(limit,{replyEndpoint:'1'.repeat(64)}));
    expect(candidates([old],now({message:'又有落叶打在窗上了。'})).map(t => t.message)).toEqual([limit]);
    // 旧版没有端点和依赖的记录，无法确认后续对话独立于之前的回想。
    delete old.turns.at(-1)!.replyEndpoint;
    expect(candidates([old],now({message:'又有落叶打在窗上了。'}))).toEqual([]);
  });

  it('保留旧排序作为离线对照。默认不拿近文命中或无关原话补齐，跨来源去重，最多两条',() => {
    const exact = topic(turn('以前的信封都留着邮戳，我到现在还舍不得拆。'));
    const distant = topic(turn('街灯照到车窗上，坐在后排能看见整条街。'));
    const near = topic(turn('墙上的挂画总是歪掉。'));
    const other = [topic(turn('我刚买了蓝色信封。')),topic(turn('这张邮戳看不出年份。')),topic(turn('那个印章能当邮戳用吗。'))];
    const current = now();
    current.turns.unshift(turn('墙上的挂画一晃就掉了。'));
    const old = [...other,distant,near,exact,topic(turn(exact.turns[0]!.message))];
    const last = current.turns.at(-1)!;
    const baseline = recallCandidates(old,memory(...old),current,last,topicContext(current,last),'baseline');
    expect(baseline).toHaveLength(4);
    expect(baseline.map(t => t.topicId)).toEqual(expect.arrayContaining([distant.id,near.id]));
    expect(candidates(old,current).map(t => t.message)).toEqual([exact.turns[0]!.message]);
    old.push(topic(turn('以前的信封都留着邮戳，我到现在还舍不得拆！')));
    expect(candidates(old,current)).toHaveLength(1);
    old.push(topic(turn('信封上的邮戳是红色的。')),topic(turn('留着信封，邮戳就能认出年份。')));
    expect(candidates(old,current)).toHaveLength(2);
  });

  it('当轮拒绝先于匹配，只把用户自己的指示当成请求',() => {
    const old = topic(turn('我在公交总站丢了那顶橙帽子。'));
    const config = memory(old);
    for (const message of ['公交总站那顶帽子，先别找了。','橙帽子我不想翻了。','多谢，今天聊到这里吧。','九点半到十一点有多久？']) {
      expect(recallIntent(message),message).toBe('skip');
      expect(candidates([old],now({message}),config)).toEqual([]);
    }
    expect(recallIntent('他说“今天就聊到这里吧”，这像是生气了吗？')).toBe('auto');
    expect(recallIntent('“先别找了”是我以前说过的话吗？')).toBe('lookup');
    expect(candidates([old],now({ message:'帮我找找以前说的那顶橙帽子。' }),config)).toHaveLength(1);
    expect(config).toEqual(memory(old));
  });

  it('没有共同双字时可凭两句都写明的动作相连，单有相同物件或语气不够',() => {
    const message = '一有来电，我就得马上跑回值班室。';
    const earlier = '把手机提醒静音了，等下班再回也行。';
    const common = [...recallTerms(message)].filter(t => recallTerms(earlier).has(t));
    expect(common).toEqual(['@响应时机']);
    const old = topic(turn(earlier));
    const noise = topic(turn('我的手机来电背景换成了河边的照片。'));
    expect(candidates([noise,old],now({message})).map(t => t.message)).toEqual([earlier]);
    expect(candidates([old],now({message:'这台电话的铃声有点轻。'}))).toEqual([]);
    expect(candidates([old],now({message:'那我先赶紧出门。'}))).toEqual([]);
  });

  it('索引、回读和旧回复复查都排除有上游依赖的发言',() => {
    const prior = topic(turn('这条来源只出现在上一段回复里。'));
    const old = topic(turn('明天还要找信封和邮戳。',{recallDependencies:[{...reference(prior),stamp:'a'.repeat(64)}]}));
    expect([...recallEntries(old,new Set())]).toEqual([]);
    expect(recallableTurnIds(old,memory(old)).size).toBe(0);
    expect(candidates([old],now())).toEqual([]);
  });

  it('附在原话里或单独追加的不记指示同时约束索引、出站和历史复查，不改变白名单',() => {
    const privateLine = '我在钟楼门口捡到一个信封，邮戳上印着海松。';
    for (const stop of ['这句别记。','请不要把刚才那句话记下来。','这段别拿到别处聊。','这件事不要在其他对话里提。']) {
      const old = topic(turn(privateLine));
      const config = memory(old);
      expect(candidates([old],now(),config),stop).toHaveLength(1);
      const directive = privateLine+stop;
      expect(candidates([old],now({message:directive}),config),stop).toEqual([]);
      expect(candidates([topic(turn(directive))],now()),stop).toEqual([]);
      old.turns.push(turn(stop));
      expect([...recallEntries(old,new Set())],stop).toEqual([]);
      expect(recallableTurnIds(old,config).size,stop).toBe(0);
      expect(candidates([old],now(),config),stop).toEqual([]);
      const next = turn('后来买的信封上印着一枚蓝色邮戳。');
      old.turns.push(next);
      expect(candidates([old],now(),config).map(r=>r.turnId),stop).toEqual([next.id]);
      expect(recallableTurnIds(old,config),stop).toEqual(new Set([next.id]));
      expect(config).toEqual(memory(old));
    }
  });

  it('只排除点明的一句，不把台词里的不记指示当成当前授权变化',() => {
    const first = turn('我在邮局买了信封，邮戳是蓝色。');
    const middle = turn('我在钟楼捡到一封挂号信。');
    const quoted = turn('他举着信封念台词“这句别记”，邮戳都糊了。');
    const old = topic(first,middle,turn('这句别记。'),quoted);
    expect(recallableTurnIds(old,memory(old))).toEqual(new Set([first.id,quoted.id]));
    expect(recallIntent('她说“这段别拿到别处聊”，听着有点紧张吗？')).toBe('auto');
    expect(recallIntent('信封上的邮戳，别记错颜色了。')).toBe('auto');
    old.turns.push(turn('这轮先不要跨话题联想。'));
    expect(recallableTurnIds(old,memory(old))).toEqual(new Set([first.id,quoted.id]));
    const look = now({message:'“这句别记”这句台词和信封上的邮戳有什么关系？'});
    expect(candidates([old],look).map(t=>t.turnId)).toEqual([quoted.id]);
  });

  it('回想后两轮不追加其他来源，即使历史因范围或预算不可见也不重复发送',() => {
    const old = topic(turn('这次回去发现街角又换了招牌。'),turn('太久没见过贴了邮戳的信封了。'));
    const current = now();
    current.turns.unshift(turn('曾在这里想起旧店。',{ recalled:[reference(old)],excluded:true }));
    for (let i=0; i<2; ++i) {
      expect(candidates([old],current)).toEqual([]);
      expect(candidates([old,topic(turn('第一次看到信封与邮戳。'))],current)).toEqual([]);
      current.turns.splice(-1,0,turn('今天聊了些别的。'));
    }
    expect(candidates([old],current)[0]!.turnId).toBe(old.turns[1]!.id);
  });

  it('回想和引用构成的间接环路也不进入候选池',() => {
    const current = now();
    const first = topic(turn('另一段关于信封和邮戳的话。'),turn('刚刚曾提起过。',{ recalled:[reference(current)] }));
    const second = topic(turn('再一段关于信封和邮戳的话。'),turn('刚刚又提起过。',{ sources:[
      { kind:'topic',id:first.id,item:first.turns[0]!.id,stamp:'1',title:'引用',attribution:'我',excerpt:'刚刚' },
    ] }));
    expect(candidates([second,first],current)).toEqual([]);
  });

  it('清理回想派生的回复、关联卡片与旧版本，可重入且保留独立用户记录',() => {
    const old = topic(turn('不希望留下的旧话。'));
    const linked = turn('本轮是自己写下的内容。',{ recalled:[reference(old)],answer:'派生文字',personaName:'自定义' });
    const current = topic(linked,turn('另一次独立聊天。'));
    const kept = card(linked);
    const ai = card(linked,{ origin:'ai',body:'派生文字' });
    current.ideas = [kept,ai];
    current.ties = [{ id:randomUUID(),from:kept.id,to:ai.id,type:'from',note:'派生文字',batch:linked.id,branch:'',accepted:false,touched:false }];
    current.versions = [{ at:current.updatedAt,revision:0,reason:'整理前',ideas:[kept,ai],ties:[...current.ties] }];
    expect(scrubTopic(current,old.id)).toBe(true);
    expect(scrubTopic(current,old.id)).toBe(false);
    expect(TopicSchema.parse(current).turns[0]).toMatchObject({ cleared:true,excluded:true,done:true,message:linked.message });
    expect(JSON.stringify(current)).not.toContain('派生文字');
    expect(linked.recalled).toBeUndefined();
    expect(current.ideas).toEqual([kept]);
    expect(current.turns[1]!.answer).toBeTruthy();
  });
});
