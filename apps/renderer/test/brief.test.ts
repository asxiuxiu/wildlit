import { expect, it } from 'vitest';
import { TopicSchema, TopicStartSchema, workItems, type Idea, type TopicTurn } from '@inkframe/shared';
import { directions, productionBrief, promptFor, medium, workKind, materialPack, mediaDescription, tabs } from '../src/studio/brief';
import { formatNote, parseNote, sheets } from '../src/studio/worldFields';

it('跨方向共用材料，保留说话人及待定标记，严格按分支、出处与状态选材', () => {
  const items: Idea[] = [];
  const turns:TopicTurn[] = [];
  function add(body:string, idea:Partial<Idea> = {}, turn:Partial<TopicTurn> = {}) {
    const id = crypto.randomUUID();
    items.push({ id:crypto.randomUUID(), turns:[id], batch:id, kind:'intent', origin:'author', state:'kept', body,
      branch:'', time:'', check:false, touched:true, ...idea });
    turns.push({ id, at:'', message:body, branch:'', mode:'follow', sources:[], only:false, organize:false,
      chat:false, exclude:[], excluded:false, correction:false, done:true,...turn });
  }
  add('灯亮了',{ state:'decided' });
  add('修好开关',{ kind:'game', origin:'ai', branch:'回来' });
  add('从反光切入',{ kind:'video' });
  add('独白',{ kind:'novel' });
  add('其他剧情',{ branch:'出发' });
  add('别再提',{ blocked:true });
  add('还没看',{ state:'proposed' });
  add('私人阅读',{ kind:'reading' });
  add('私人参照',{ kind:'reference' });
  add('已清除',{}, { cleared:true });
  add('已排除',{}, { excluded:true });
  add('带附件的派生内容',{}, { sources:[{ kind:'topic', id:crypto.randomUUID(), item:crypto.randomUUID(), stamp:'1', excerpt:'私事',title:'过往',attribution:'我' }] });
  const topic = TopicSchema.parse({ id:crypto.randomUUID(),revision:1,updatedAt:'',title:'小镇',purpose:'plan',ideas:items,turns,
    paused:false,archived:false,question:'',versions:[],ties:[],branches:['回来','出发'] });
  expect(workItems(topic,'').map(i => i.body)).toEqual(['灯亮了','从反光切入','独白']);
  const game = workItems(topic,'回来');
  expect(game.map(i => i.body)).toEqual(['灯亮了','修好开关','从反光切入','独白']);
  const text = productionBrief(directions.game.tasks.核心玩法,game);
  expect(text).toContain('已定 · 我');
  expect(text).toContain('待定 · AI 提议');
  expect(text).toContain('镜头设计');
  expect(text).toContain('小说设计');
  expect(mediaDescription(game)).toBe('灯亮了\n\n修好开关\n\n从反光切入\n\n独白');
  expect(productionBrief('试试',[])).toBe('');
});

it('多栏内容、正文中的伪字段名、旧笔记与自由修订后的内容可无损往返', () => {
  for (const tab of tabs) for (const sheet of sheets[tab]) {
    const values = Object.fromEntries(sheet.fields.map(([name]) => [name,' 风声\n时长　3 秒\n　\n【玩法】\n']));
    const body = formatNote(sheet,values);
    expect(parseNote(tab,body).values).toEqual(values);
    if (sheet.name) {
      expect(parseNote(tab,body+'\n手动追加')).toMatchObject({ template:'',values:{ 创作笔记:body+'\n手动追加' } });
      expect(parseNote(tab,'旧笔记')).toMatchObject({ template:'',values:{ 创作笔记:'旧笔记' } });
    }
  }
});

it('导出游戏素材、语料及选区内的来源关系，不带私有标识、未确认关系或自由备注', () => {
  const id = crypto.randomUUID();
  const item:Idea = { id,turns:[id],batch:id,kind:'game',origin:'author',state:'kept',time:'',branch:'',touched:true,check:false,
    body:formatNote(sheets.game[1]!,{ 素材描述:'车站小灯',规格:'正面' }) };
  const line = { ...item,id:crypto.randomUUID(),body:formatNote(sheets.game[2]!,{ 台词:'你来了。',说话人:'列车员' }) };
  const tie = { id,from:line.id,to:id,type:'from' as const,note:'私下备注',batch:id,branch:'',accepted:true,touched:true };
  const pack = materialPack([item,line],[tie,{ ...tie,to:crypto.randomUUID() },{ ...tie,accepted:false }]);
  expect(pack.materials).toMatchObject([
    { number:1,kind:'游戏素材',template:'素材',fields:{ 素材描述:'车站小灯',规格:'正面' } },
    { number:2,kind:'游戏对白',template:'对白',fields:{ 台词:'你来了。',说话人:'列车员' } },
  ]);
  expect(pack.links).toEqual([{ from:2,to:1,type:'来自' }]);
  expect(JSON.stringify(pack)).not.toContain(id);
  expect(JSON.stringify(pack)).not.toContain('私下备注');
});

it('依赖与来源共同限制每次关联的条数', () => {
  const deps = Array.from({ length:24 },() => crypto.randomUUID());
  const request = { id:crypto.randomUUID(),turnId:crypto.randomUUID(),revision:0,purpose:'plan',chat:false,mode:'follow',
    message:'灯',branch:'',only:true,organize:false,exclude:[],sources:[],note:{ kind:'game',dependsOn:deps,fromIdeas:[deps[0]] } };
  expect(TopicStartSchema.safeParse(request).success).toBe(true);
  request.note.fromIdeas = [crypto.randomUUID()];
  expect(TopicStartSchema.safeParse(request).success).toBe(false);
});


it('独立画面和单镜只带自己的文字，小说提纲保留旧字段且禁止代写', () => {
  const id = crypto.randomUUID();
  function item(kind:Idea['kind'],body:string):Idea {
    return { id,turns:[id],batch:id,kind,origin:'ai',state:'kept',time:'',branch:'',touched:true,check:false,body };
  }
  for (const tab of tabs) expect(medium(workKind(tab))).toBe(tab);
  const image = item('visual',formatNote(sheets.image[0]!,{主体与环境:'雪中候车人',避开:'可识别的站名'}));
  const shot = item('video',formatNote(sheets.video[0]!,{画面与动作:'倒影消失',时长:'4秒',运镜:'慢推'}));
  expect(promptFor(image)).toBe('雪中候车人\n避开　可识别的站名');
  expect(promptFor(shot)).toMatch(/倒影消失[\s\S]+慢推[\s\S]+4秒[\s\S]+连续镜头/);
  expect(promptFor(shot)).not.toContain('雪中候车人');
  const scene = item('novel','【场景】\n场景片段　窗外的空城\n叙述视角　路人');
  expect(parseNote('novel',scene.body).values).toMatchObject({场景要点:'窗外的空城',叙述视角:'路人'});
  expect(promptFor(scene)).toContain('不得代写');
  for (const task of Object.values(directions.novel.tasks)) expect(productionBrief(task,[scene])).toContain('不得代写');
});

it('图像交付只清理模型附加的标题与围栏，可回看原文，保留反向约束', () => {
  const id = crypto.randomUUID();
  const original = '可复制的绘图提示词：\n\n雨后旧校门，湿脚印沿地面通向铁栅栏。';
  const image:Idea = {id,turns:[id],batch:id,kind:'visual',origin:'ai',state:'kept',time:'',branch:'',touched:true,check:false,
    body:formatNote(sheets.image[0]!,{主体与环境:original,避开:'人物和脚印倒影'})};
  expect(mediaDescription([image])).toBe('雨后旧校门，湿脚印沿地面通向铁栅栏。\n避开　人物和脚印倒影');
  expect(parseNote('image',image.body).values['主体与环境']).toBe(original);
  expect(promptFor({...image,body:'**绘图提示词：**\n\x60\x60\x60text\n旧校门\n\x60\x60\x60'})).toBe('旧校门');
});
