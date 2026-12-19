import { expect, it } from 'vitest';
import { TopicSchema, type TopicTurn, type Idea, type MediaAsset, type StudioReference } from '@inkframe/shared';
import { matchesTrail, revisions, timeline, trailPage, trailWindow } from '../src/studio/trailModel';

const at = (n:number) => new Date(Date.UTC(2026,11,18,n)).toISOString();
const id = () => crypto.randomUUID();

function fixture() {
  function turn(n:number,message:string,extra:Partial<TopicTurn> = {}):TopicTurn {
    return { id:id(), at:at(n), message, branch:'', mode:'follow', only:false, organize:false, exclude:[], sources:[],
      chat:true, done:true, correction:false, excluded:false, ...extra };
  }
  const start = turn(1,'清晨的灯',{
    news:{query:'路灯',items:[{title:'天亮后灯才打开',date:'2026-12-17',url:'https://example.com/lamp'}]},
  });
  const stop = turn(2,'不是钟楼',{correction:true});
  const path = turn(4,'气象站里空无一人',{branch:'气象站',guide:'video',answer:'从门外拍。'});
  const item:Idea = { id:id(),turns:[path.id],batch:path.id,kind:'video',origin:'ai',state:'kept',body:'缓慢推近',
    branch:path.branch, time:'',touched:true,check:false,adopted:{at:at(5),start:0,end:4} };
  const topic = TopicSchema.parse({ id:id(),revision:1,updatedAt:at(8),title:'天色',purpose:'plan',
    turns:[start,stop,path], paused:false,archived:false,question:'',versions:[],ties:[],branches:[path.branch],
    developed:{at:at(3),turnId:start.id},forks:[{at:at(3),name:path.branch,turnId:start.id}],
    ideas:[item,{...item,id:id(),body:'手电光'}] });
  const ref:StudioReference = { id:id(),revision:1,link:'https://example.com/cut',keep:'',avoid:'' };
  const asset:MediaAsset = { id:id(),topicId:topic.id,kind:'video',branch:path.branch,fromIdeas:[item.id],
    name:'预览',model:'',tool:'',createdAt:at(6),mime:'video/mp4',bytes:1,profileId:id(),prompt:'门口',revision:1 };
  return {topic,ref,asset,path};
}

it('从取材和改口走到生成物，分岔与同刻展开合并，多个镜头只对应一次采纳，旧参考不冒充起点',() => {
  const {topic,ref,asset,path} = fixture();
  const events = timeline(topic,undefined,'全部',[ref],[asset]);
  expect(events.map(e => e.kind)).toEqual(['talk','talk','fork','talk','adopt','media','reference']);
  expect(events[2]).toMatchObject({kind:'fork',developed:true,name:path.branch});
  expect(events[4]).toMatchObject({kind:'adopt',turn:path,ideas:topic.ideas});
  expect(events.at(-1)?.at).toBe('');
  expect(timeline(topic,path.branch,'全部',[],[asset]).map(e => e.kind)).toEqual(['talk','fork','talk','adopt','media']);
  expect(timeline(topic,'','产出',[],[asset])).toEqual([]);
  expect(timeline(topic,path.branch,'产出',[],[asset]).map(e => e.kind)).toEqual(['adopt','media']);
  expect(timeline(topic,undefined,'取材',[ref],[asset]).map(e => e.kind)).toEqual(['talk','reference']);
  expect(timeline(topic,undefined,'转折',[],[]).map(e => e.kind)).toEqual(['talk','fork']);
});

it('允许从来源、原话或分支检索，但不穿透已排除的对话、采纳选段及私密卡片',() => {
  const {topic} = fixture();
  expect(matchesTrail(topic,'打开 气象站 视频')).toBe(true);
  expect(matchesTrail(topic,'推近')).toBe(true);
  topic.ideas[0]!.blocked = true;
  expect(matchesTrail(topic,'推近')).toBe(false);
  topic.turns[2]!.excluded = true;
  expect(matchesTrail(topic,'手电光')).toBe(false);
  expect(matchesTrail(topic,'从门外拍')).toBe(false);
  expect(timeline(topic,undefined,'产出',[],[])).toEqual([]);
});

it('前后版本只展示有意义的改动，忽略重复快照',() => {
  const {topic} = fixture();
  const current = topic.ideas[0]!;
  const snapshot = {revision:1,reason:'修改前',at:at(6),ideas:[{...current,body:'固定机位'}],ties:[]};
  topic.versions.push(snapshot,snapshot);
  expect(revisions(topic).get(current.id)?.map(i => i.body)).toEqual(['固定机位','缓慢推近']);
});

it('可按用户记下的出处类型、标题、链接片段检索，排除后不再出现在取材筛选中',() => {
  const {topic} = fixture();
  const turn = topic.turns[1]!;
  turn.origin = {kind:'book',title:'山里的小屋',link:'https://example.org/p71'};
  expect(matchesTrail(topic,'书 小屋 p71')).toBe(true);
  expect(timeline(topic,undefined,'取材',[],[]).map(e => e.key)).toContain(turn.id);
  turn.excluded = true;
  expect(matchesTrail(topic,'小屋')).toBe(false);
  expect(timeline(topic,undefined,'取材',[],[]).map(e => e.key)).not.toContain(turn.id);
});

it('搁置和重新采纳的时间使用当时的修改记录，保留当时的文本，后续排除也覆盖旧版',() => {
  const {topic} = fixture();
  const item = topic.ideas[0]!;
  const older = {revision:1,reason:'修改前',at:at(5),changedAt:at(7),ideas:[{...item}],ties:[]};
  const parked:Idea = {...item,body:'向右侧移动',state:'parked'};
  topic.versions = [older,{...older,revision:2,at:at(7),changedAt:at(8),ideas:[parked]}];
  const changes = () => timeline(topic,undefined,'转折',[],[]).filter(e => e.kind === 'choice');
  expect(changes()).toMatchObject([
    {at:at(7),changes:[{before:'kept',after:parked}]},
    {at:at(8),changes:[{before:'parked',after:item}]},
  ]);
  topic.turns[2]!.excluded = true;
  expect(changes()).toEqual([]);
});

it('改口对照只看同路径上一轮或明确引用，分岔首轮可回看锚点，排除和清理优先', () => {
  const {topic} = fixture();
  const [start, stop, fork] = topic.turns;
  fork!.correction = true;
  const previous = () => timeline(topic,undefined,'转折',[],[]).flatMap(row =>
    row.kind === 'talk' && row.turn.id === fork!.id && row.previous ? [row.previous.id] : []);
  expect(previous()).toEqual([start!.id]);
  fork!.replyTo = stop!.id; // 虽然时间上紧邻，它在主线分岔点之后。
  expect(previous()).toEqual([]);
  fork!.replyTo = start!.id;
  expect(previous()).toEqual([start!.id]);
  start!.excluded = true;
  expect(previous()).toEqual([]);
  start!.excluded = false;
  start!.cleared = true;
  expect(previous()).toEqual([]);
});

it('单改内容也算转折，按真实修改时间核对原句，不展示旧版被禁止的卡片', () => {
  const {topic} = fixture();
  const item = topic.ideas[0]!;
  const before = { ...item, body:'背对站台的固定机位' };
  topic.versions.push({ revision:1, reason:'修改前', at:at(4), changedAt:at(7), ideas:[before], ties:[] });
  const changes = () => timeline(topic,undefined,'转折',[],[]).filter(e => e.kind === 'choice');
  expect(changes()).toMatchObject([{at:at(7), changes:[{beforeBody:before.body, after:item}]}]);
  before.blocked = true;
  expect(changes()).toEqual([]);
});

it('长链先显示首尾，分批展开后顺序完整，短链和空链不重复', () => {
  const {topic} = fixture();
  topic.turns = Array.from({length:121},(_,n) => ({...topic.turns[0]!, id:id(), at:at(n)}));
  const rows = timeline(topic,'','全部',[],[]);
  const initial = trailWindow(rows,trailPage);
  expect(initial.head[0]).toBe(rows[0]);
  expect(initial.tail.at(-1)).toBe(rows.at(-1));
  expect(initial.gap).toBe(rows.length-trailPage);
  const more = trailWindow(rows,trailPage*2);
  expect(more.tail.slice(-initial.tail.length)).toEqual(initial.tail);
  for (const list of [rows,rows.slice(0,2),[]]) {
    const {head,gap,tail} = trailWindow(list,trailPage*3);
    expect(gap).toBe(0);
    expect([...head,...tail]).toEqual(list);
  }
});
