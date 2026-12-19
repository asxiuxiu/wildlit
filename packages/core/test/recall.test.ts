import { describe, expect, it } from 'vitest';
import { TopicPreviewSchema, TopicSchema, type Idea, type Topic, type TopicMemory, type TopicTurn } from '@inkframe/shared';
import { recallableTurnIds, recallCandidates, scrubTopic, topicContext } from '../src';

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
    const old = topic(turn('后来我又走到那家旧邮局。'));
    old.ideas.push(card(old.turns[0]!));
    const other = topic(turn('这是一件不能发送的事。'));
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
    const old = topic(turn('有时会躲进琴房的角落听一会儿。'));
    const restrictions:Partial<TopicTurn>[] = [
      { mode:'quiet' }, { mode:'listen' }, { branch:'岔路' }, { only:true }, { from:randomUUID() },
      { exclude:[randomUUID()] }, { focus:randomUUID() }, { replyTo:randomUUID() },
      { sources:[{ kind:'topic',id:randomUUID(),item:randomUUID(),stamp:'1',title:'来源',attribution:'用户',excerpt:'只给一次' }] },
      { excluded:true }, { cleared:true }, { guide:'novel' }, { studioNote:true }, { correction:true },
      { message:'帮我做游戏机制' },
    ];
    for (const change of restrictions) {
      expect(candidates([old],now(change))).toEqual([]);
      expect(candidates([topic(turn('很短的私人记录留在这里。',change))],now())).toEqual([]);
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
    expect(candidates([old],now(),config).map(c => c.turnId)).toEqual([old.turns[8]!.id]);
    expect(recallableTurnIds(old,config)).toEqual(new Set([old.turns[8]!.id]));
  });

  it('既能当场拒绝跨话题，也能事后撤回，复核不因冷却漏掉允许的原话',() => {
    const old = topic(turn('以前我常在公园里吃早饭。'));
    const config = memory(old);
    const current = now();
    current.turns.unshift(turn('想到以前说过的一段话。',{ recalled:[reference(old)] }));
    expect(candidates([old],current)).toEqual([]);
    expect(recallableTurnIds(old,config)).toEqual(new Set([old.turns[0]!.id]));
    expect(recallableTurnIds(old,memory()).size).toBe(0);
    expect(candidates([old],now({ message:'这回不要跨话题联想。' }))).toEqual([]);
    old.turns.push(turn('这件事别在其他对话里提。'));
    expect(candidates([old],now())).toEqual([]);
    expect(recallableTurnIds(old,config).size).toBe(0);
  });

  it('整条过长的原话不截取，跳过简短应答、未发送成功、新闻和其他话题的回想',() => {
    const limit = '落叶打在窗上'.repeat(50);
    const old = topic(turn('嗯。'),turn('哈哈哈哈哈哈哈哈。'),turn('这条是没等到回复的。',{ answer:undefined }),
      turn(limit+'啊'),turn('这条会牵涉到另一段经历。',{ recalled:[reference(now())] }),
      turn('查询外部资料得来的信息。',{ newsFrom:randomUUID() }),turn(limit));
    expect(candidates([old],now()).map(t => t.message)).toEqual([limit]);
  });

  it('既找当前与最近的原话，也给字面无关的片段留一个位置，去重且最多四条',() => {
    const exact = topic(turn('以前的信封都留着邮戳，我到现在还舍不得拆。'));
    const distant = topic(turn('街灯照到车窗上，坐在后排能看见整条街。'));
    const near = topic(turn('墙上的挂画总是歪掉。'));
    const other = [topic(turn('我刚买了蓝色信封。')),topic(turn('这张邮戳看不出年份。')),topic(turn('那个印章能当邮戳用吗。'))];
    const current = now();
    current.turns.unshift(turn('墙上的挂画一晃就掉了。'));
    const picked = candidates([...other,distant,near,exact,topic(turn(exact.turns[0]!.message))],current);
    expect(picked).toHaveLength(4);
    expect(new Set(picked.map(t => t.message)).size).toBe(4);
    expect(picked[0]!.message).toBe(exact.turns[0]!.message);
    expect(picked.map(t => t.topicId)).toEqual(expect.arrayContaining([distant.id,near.id]));
  });

  it('回想后两轮不追加其他来源，即使历史因范围或预算不可见也不重复发送',() => {
    const old = topic(turn('这次回去发现街角又换了招牌。'),turn('太久没走过这条路了。'));
    const current = now();
    current.turns.unshift(turn('曾在这里想起旧店。',{ recalled:[reference(old)],excluded:true }));
    for (let i=0; i<2; ++i) {
      expect(candidates([old],current)).toEqual([]);
      expect(candidates([old,topic(turn('第一次放风筝时风很大。'))],current)).toEqual([]);
      current.turns.splice(-1,0,turn('今天聊了些别的。'));
    }
    expect(candidates([old],current)[0]!.turnId).toBe(old.turns[1]!.id);
  });

  it('回想和引用构成的间接环路也不进入候选池',() => {
    const current = now();
    const first = topic(turn('另一段可以独立存在的话。'),turn('刚刚曾提起过。',{ recalled:[reference(current)] }));
    const second = topic(turn('再一段可以独立存在的话。'),turn('刚刚又提起过。',{ sources:[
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
