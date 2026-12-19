import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { TopicActionSchema, TopicSchema, TopicStartSchema, pathTurns, type Topic, type TopicAction } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { changeTopic, startTurn } from '../src/services/topics';
import { readScope } from '../src/sync/snapshot';

const cleanup:Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0)) close(); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-trail-'));
  const boot = bootstrap(dir);
  cleanup.push(() => { boot.close(); rmSync(dir,{recursive:true,force:true}); });
  const {repos} = boot.ctx;
  const add = (message:string,topic?:Topic,branch = '') => startTurn(repos,{
    id:topic?.id ?? randomUUID(),revision:topic?.revision ?? 0,purpose:topic?.purpose ?? 'collect',
    turnId:randomUUID(),message,branch,mode:'follow',only:false,sources:[],organize:false,exclude:[],chat:true,
  });
  const edit = (t:Topic,a:TopicAction) => changeTopic(repos,t.id,t.revision,TopicActionSchema.parse(a));
  return {add,edit,repos};
}

it('手动出处允许只记书名；只接受 http(s) 链接，保留片段标记，拒绝凭据和伪证据',() => {
  const {repos} = fixture();
  const input = { id:randomUUID(),turnId:randomUUID(),revision:0,purpose:'collect',message:'我记得一种声音。',
    chat:false,branch:'',mode:'follow',organize:false,sources:[],exclude:[],only:false };
  const origin = {kind:'book',title:'  雨巷  '};
  const saved = startTurn(repos,TopicStartSchema.parse({...input,origin}));
  expect(repos.topics.get(saved.id)?.turns[0]?.origin).toEqual({kind:'book',title:'雨巷'});
  const snapshot = readScope(repos.db,{toKey:new Map(),toLocal:new Map()},null);
  expect(JSON.parse(String(Object.values(snapshot.tables.topic!)[0]!.content)).turns[0].origin).toEqual({kind:'book',title:'雨巷'});
  for (const link of ['http://example.org','https://example.org/a#t=38']) {
    expect(TopicStartSchema.parse({...input,origin:{...origin,link}}).origin?.link).toBe(link);
  }
  for (const link of ['javascript:alert(1)','file:///tmp/local','https://foo:bar@example.org','http://','https://ex ample.org']) {
    expect(TopicStartSchema.safeParse({...input,origin:{...origin,link}}).success).toBe(false);
  }
  expect(TopicStartSchema.safeParse({...input,origin:{...origin,excerpt:'未经定位的原话'}}).success).toBe(false);
  expect(TopicStartSchema.safeParse({...input,origin:{...origin,title:' '}}).success).toBe(false);
});

it('从一轮闲谈原地展开构思，分岔可接着分岔，锚点以后的原路径对话保持独立',() => {
  const {add,edit,repos} = fixture();
  const seed = add('那栋楼的灯只在清晨亮。');
  const id = seed.turns[0]!.id;
  const first = edit(seed,{op:'develop'});
  expect(first).toMatchObject({id:seed.id,purpose:'plan',developed:{turnId:id},turns:seed.turns});
  expect(edit(first,{op:'develop'}).developed).toEqual(first.developed);
  const main = add('我先假设它是一座钟楼。',repos.topics.get(seed.id)!);
  const fork = edit(main,{op:'develop',name:'  气象站 ',id});
  expect(fork.branches).toEqual(['气象站']);
  expect(fork.forks).toMatchObject([{turnId:id,name:'气象站'}]);
  const weather = add('雨停了，灯才亮。',fork,'气象站');
  const parent = weather.turns.at(-1)!;
  const later = add('有人从天台下来。',weather,'气象站');
  const nested = edit(later,{op:'develop',name:'没有人下来',id:parent.id});
  const end = add('窗帘被风吹透。',nested,'没有人下来');
  const history = pathTurns(end,'没有人下来');
  expect(history.map(t => t.message)).toEqual([seed.turns[0]!.message,parent.message,end.turns.at(-1)!.message]);
  expect(pathTurns(end,'').map(t => t.message)).toEqual(main.turns.map(t => t.message));
  expect(repos.topics.list()).toEqual([end]);
  const snapshot = readScope(repos.db,{toKey:new Map(),toLocal:new Map()},null);
  expect(TopicSchema.parse(JSON.parse(String(Object.values(snapshot.tables.topic!)[0]!.content)))).toEqual(end);
  expect(() => edit(main,{op:'develop',id,name:'旧版本'})).toThrow();
});

it('不能误接被排除的轮次、空白分岔、已收起的同名分支或不存在的起点',() => {
  const {add,edit,repos} = fixture();
  const seed = add('我不想把昨天的事写进故事。');
  const id = seed.turns[0]!.id;
  const hidden = edit(seed,{op:'exclude',id,value:true});
  expect(() => edit(hidden,{op:'develop',id,name:'如果'})).toThrow();
  expect(() => edit(hidden,{op:'develop',name:'如果'})).toThrow();
  expect(() => edit(hidden,{op:'develop',id:randomUUID(),name:'如果'})).toThrow();
  expect(repos.topics.get(seed.id)?.purpose).toBe('collect');
  const open = edit(hidden,{op:'exclude',id,value:false});
  const fork = edit(open,{op:'develop',name:'另一条路',id});
  const removed = edit(fork,{op:'branch',name:'另一条路',remove:true});
  expect(() => edit(removed,{op:'develop',name:'另一条路',id})).toThrow();
});

it('把回复改编为多个分镜，保存原句区间、署名、所属分支和改写前版本',() => {
  const {add,edit,repos} = fixture();
  const seed = add('我记得有两个太阳。');
  const fork = edit(seed,{op:'develop',name:'镜面',id:seed.turns[0]!.id});
  const turn = add('如果水里倒映着另一个太阳呢？',fork,'镜面');
  const last = turn.turns.at(-1)!;
  last.answer = '镜头一，先看水面。镜头二，抬头看天空。';
  const source = repos.topics.save(turn)!;
  const action:TopicAction = {op:'adopt',id:last.id,speaker:'ai',kind:'video',
    body:'先看水面。镜头二，抬头看天空。',bodies:['水面特写','仰视天空']};
  expect(() => edit(source,{...action,body:'并没有这句话'})).toThrow();
  expect(() => edit(source,{...action,speaker:'author'})).toThrow();
  const revised = edit(source,action);
  expect(revised.ideas.map(i => i.body)).toEqual(action.bodies);
  for (const item of revised.ideas) {
    expect(item).toMatchObject({origin:'ai',branch:'镜面',turns:[last.id],kind:'video',state:'kept',touched:true});
    expect(last.answer.slice(item.adopted!.start,item.adopted!.end)).toBe(action.body);
  }
  expect(revised.versions.at(-1)?.ideas).toHaveLength(0);
  expect(revised.versions.at(-1)?.changedAt).toEqual(expect.any(String));
  const blocked = edit(revised,{op:'change',id:revised.ideas[0]!.id,blocked:true});
  expect(() => edit(blocked,action)).toThrow();
});

it('先聊再直接提出设计请求，主动保留才转入构思，采纳失败不改对话状态',()=>{
  const {add,edit,repos}=fixture();
  const seed=add('请帮我把旧车站拍成短片。');
  const turn=seed.turns[0]!;
  const act:TopicAction={op:'adopt',develop:true,id:turn.id,speaker:'author',kind:'video',body:turn.message,bodies:['【分镜】旧车站']};
  expect(()=>edit(seed,{...act,body:'不存在的原话'})).toThrow();
  expect(repos.topics.get(seed.id)?.purpose).toBe('collect');
  const chosen=edit(seed,act);
  expect(chosen).toMatchObject({id:seed.id,purpose:'plan',developed:{turnId:turn.id}});
  expect(chosen.ideas.at(-1)?.turns).toEqual([turn.id]);
});
