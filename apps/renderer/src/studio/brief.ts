import { BRIEF_GUIDANCE, IDEA_KINDS, IDEA_RELATIONS, type Idea, type Topic, type WorkKind } from '@inkframe/shared';
import type { Direction } from '../store';
import { parseNote } from './worldFields';

export const directions = {
  world: {
    title:'设定', action:'提炼设定',
    tasks:{
      '试两种感觉':'用两个很短的画面试探同一种感觉。只改变一个具体细节，其他条件保持相同。留给我判断哪一个更接近。',
      '概念图':'为同一个瞬间设计一张概念图。先写主体、空间关系、色彩、材质、光线和视点，再整理成可直接用于图像模型的正向提示词与避开项。区分固定设定与可调整的细节。',
      '角色设计':'提炼角色的剪影、服装材质、比例和标志物，列出各视角必须一致的特征。给出正、侧、背三视图的绘制说明和一条可用的概念图提示词。',
    },
  },
  novel: {
    title:'小说', action:'构思情节',
    tasks:{
      '场景设计':'设计一场戏。选择叙述视角，明确人物想得到什么、什么挡住了他、他做出什么选择。指出一个让读者自己补足的细节和收束这一场的动作。',
      '期待与兑现':'用三处具体事件安排读者的期待、误判和兑现，标出每处读者和人物各知道多少，指出一处可能提前泄底的细节。',
    },
  },
  image: {
    title:'图像', action:'构思画面',
    tasks:{
      '画面提示词':'给出一段可直接输入绘图工具的描述。写清主体与环境的空间关系、视角、画幅、主光方向和色调、材质细节。末尾列出需避开的元素。未定的风格或尺寸留空，不杜撰模型参数。',
      '对照两张图':'设计两条同画幅、同主体和场景的图像提示词。只改变一个视觉变量，如焦距、照明或留白比例。标明应保持一致的造型特征，便于判断变化是否符合预期。',
    },
  },
  video: {
    title:'视频', action:'拆成分镜',
    tasks:{
      '分镜与声音':'按所选材料的动作与节奏规划镜头。每个镜头单独一段，第一行标镜号和时长，另起行写画面、景别与机位、运镜、声音。检查动作衔接、视线方向、剪辑点与总时长。未确定的时长标为待定。',
      '首尾帧':'只设计一个连续镜头。分别写首帧和尾帧的绘图提示词，保持人物造型、光线与空间方位一致。另写一条视频提示词，说明中间的动作、运镜和时长。',
    },
  },
  game: {
    title:'游戏', sub:'玩法与素材', action:'设计玩法',
    tasks:{
      '核心玩法':'设计一个玩家可以反复尝试的动作，写清输入、规则、选择代价、即时反馈与长期后果。举一次具体游玩过程，检验玩家能否亲自感受到创作意图。',
      '素材清单':'按场景、角色、道具、界面与音效列出所需素材。逐项写清用途、尺寸或视角、风格、状态变化、动画要求与参考描述，标出可复用部分和待定规格。',
      '角色语料':'列出角色的语气、称谓、禁用表达和情绪变化。按触发条件、对话对象、当前状态和后续反应组织游戏台词，保留不同选择的分歧。',
      '开发说明':'写一份能交给开发者的玩法说明。只描述一个场景，明确操作、初始状态、状态变化、失败和重试、必要素材与三个可复现的验收步骤。',
    },
  },
} as const;
export const tabs = Object.keys(directions) as Direction[];
export const medium = (kind: Idea['kind']): Direction => kind === 'visual' ? 'image' :
  kind === 'novel' || kind === 'video' || kind === 'game' ? kind : 'world';
export const workKind = (direction:Direction):WorkKind => direction === 'image' ? 'visual' :
  direction === 'world' ? 'intent' : direction;
export const directionIcon = (direction: Direction) => direction === 'image' ? 'frames' : direction;
const literature = '只讨论叙事结构与取舍，保留作者决定。不得代写或示范小说正文、对白、续写或润色成稿。';

export function materialName(item:Idea) {
  if (item.kind === 'game') return '游戏' + (parseNote('game',item.body).template || '设计');
  return IDEA_KINDS[item.kind];
}

export function productionBrief(task: string, items: Idea[]) {
  if (!items.length) return '';
  const lines = items.map(i => {
    const tags = [materialName(i), i.state === 'decided' ? '已定' : '待定', i.origin === 'ai' ? 'AI 提议' : '我',i.time];
    return '- ' + tags.filter(Boolean).join(' · ') + '\n  ' + i.body.replaceAll('\n','\n  ');
  });
  const outline = Object.values(directions.novel.tasks).some(v => v === task);
  return [task,outline && literature,BRIEF_GUIDANCE,...lines].filter(Boolean).join('\n\n');
}

/** 每一条都可以独立交给外部工具。只使用本条已填信息，不捎带相邻镜头或私有备注。 */
export function promptFor(item:Idea) {
  const direction = medium(item.kind);
  const {values,template} = parseNote(direction,item.body);
  const text = template ? Object.entries(values).map(([label,value]) => label+'　'+value).join('\n') : item.body;
  if (direction === 'image') {
    // 构思稿中保留原话。只有交给绘图工具的副本去掉模型添加的提示词标题和代码围栏。
    const clean = (value:string) => value
      .replace(/^\s*(?:#{1,4}\s*)?(?:\*\*)?(?:可复制的?)?(?:绘图|图像|画面|图片)?提示词(?:\*\*)?[：:](?:\*\*)?\s*/,'')
      .replace(/^\x60{3}(?:text|plain|plaintext)?\r?\n([\s\S]*?)\r?\n\x60{3}$/i,'$1').trim() || value;
    if (!template) return clean(item.body);
    return Object.entries(values).map(([label,value]) =>
      label === '主体与环境' ? clean(value) : label+'　'+value).join('\n');
  }
  if (direction === 'novel') return [literature,text].join('\n\n');
  if (direction === 'game') {
    const request = template === '素材' ? '整理美术或音效制作要求，区分各状态的共用特征与变化，未定规格标明待确认。' :
      template === '对白' ? '按说话人、触发条件、当前状态和后续反应整理角色语料，保留原台词。' : directions.game.tasks.开发说明;
    return [request,text].join('\n\n');
  }
  if (direction === 'video' && template) {
    return [text,'单个连续镜头，保持主体外观、相对位置和光源方向一致，避免无意跳切与形变。'].join('\n');
  }
  return text;
}

/** 交给生成服务的只有选定的描述，不带向对话模型提问的指令。 */
export function mediaDescription(items: Idea[]) {
  return items.map(i => i.kind === 'avoid' ? '避免　' + i.body : i.kind === 'visual' ? promptFor(i) : i.body).join('\n\n');
}

/** 外发时用选区中的序号代替内部标识，不导出项目名、历史、模型信息或指向选区外的关系。 */
export function materialPack(items: Idea[], ties: Topic['ties']) {
  const ids = new Map(items.map((item,index) => [item.id,index + 1]));
  return {
    materials:items.map((i,index) => {
      const { template, values } = parseNote(medium(i.kind),i.body);
      return {
        number:index + 1, kind:materialName(i), origin:i.origin, state:i.state, time:i.time,
        ...(template ? { template, fields:values } : { text:i.body }),
      };
    }),
    links:ties.filter(t => t.accepted && ids.has(t.from) && ids.has(t.to)).map(t =>
      ({ from:ids.get(t.from), to:ids.get(t.to), type:IDEA_RELATIONS[t.type] })),
  };
}
