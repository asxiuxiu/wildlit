import { worldNoteBody } from '@inkframe/shared';
import type { Direction } from '../store';

export interface Sheet {
  name: string;
  fields: Array<[label:string, hint:string, rows?:number]>;
}

export const sheets: Record<Direction,Sheet[]> = {
  world: [{
    name:'', fields:[['创作笔记','先记下你想保留的细节',4]],
  },{
    name:'人物', fields:[
      ['姓名','他叫什么？身边的人怎样称呼他？'], ['身份','他生活在哪里，靠什么谋生？'],
      ['外貌','身形、衣着、一个让人一眼认出的细节',2],
      ['愿望','他想要、害怕或藏着什么？'], ['关系','他在等谁，又想躲开谁？'],
    ],
  }],
  novel: [{
    name:'场景', fields:[
      ['场景要点','这场戏里，谁的处境发生了变化？',3],
      ['叙述视角','读者跟着谁走？'], ['人物动机','他到底在等什么？'],
      ['转折','意料之外发生了什么？'], ['留白','哪一点留给读者自己补足？'],
    ],
  },{
    name:'章节', fields:[
      ['章节梗概','从什么地方开始，在哪一刻收束？',4],
      ['开场','上章留下了什么？'], ['冲突','有什么挡住了主角？'],
      ['伏笔','藏下一个线索'], ['章末','下一章最想知道什么？'],
    ],
  }],
  image: [{
    name:'画面', fields:[
      ['主体与环境','想看清什么？它和周围的事物是什么关系？',3],
      ['构图与视角','画幅、主体位置、远近关系'], ['光线与色彩','光源、色调、明暗层次'],
      ['风格与材质','希望保留的手感'], ['避开','不该出现的内容'],
    ],
  }],
  video: [{
    name:'分镜', fields:[
      ['画面与动作','镜头里谁在做什么？从一个看得见的动作开始。',3],
      ['景别与机位','例如，低机位远景'], ['运镜','固定、推进或跟随…'],
      ['声音','对白、环境音、音乐'], ['时长','例如，4 秒'],
    ],
  },{
    name:'首尾帧', fields:[
      ['首帧','起始构图、光线、主体与背景的位置',2],
      ['尾帧','哪些东西留在了原地，哪些发生了变化？',2],
      ['过渡动作','镜头怎样走到终点？'], ['时长','例如，6 秒'],
    ],
  }],
  game: [{
    name:'玩法', fields:[
      ['核心动作','玩家亲手做什么，才会有你想传达的感受？',3],
      ['操作方式','玩家如何做出选择？'], ['规则与代价','限制是什么？要放弃什么？'],
      ['即时反馈','看到、听到或感受到什么？'], ['长期影响','下一次选择会有何不同？'],
    ],
  },{
    name:'素材', fields:[
      ['素材描述','写一个角色、一处场景、一件道具，或一段音效。',3],
      ['用途','在什么地方、什么状态下使用？'], ['规格','比例、视角、尺寸或时长'],
      ['风格','形状、色彩、质感或音色'], ['状态变化','需要哪些动作或变体？'],
    ],
  },{
    name:'对白', fields:[
      ['台词','写下角色会说的那句话。',3],
      ['说话人','角色、语气与情绪'], ['对话对象','这句话说给谁听？'],
      ['触发条件','什么选择让他说出这句话？'], ['后续反应','会发生什么变化？'],
    ],
  }],
};

export type Fields = Record<string,string>;

export function formatNote(sheet: Sheet, values: Fields) {
  if (!sheet.name) return values[sheet.fields[0]![0]] ?? '';
  return worldNoteBody(sheet.name, sheet.fields.map(([label]) => [label,values[label]]));
}

export function parseNote(direction: Direction, body: string) {
  const [heading,...lines] = body.split('\n');
  const sheet = sheets[direction].find(s => s.name && heading === '【' + s.name + '】');
  const values: Fields = {};
  if (sheet) {
    let current = '';
    for (const line of lines) {
      if (line.startsWith('　') && current) {
        values[current] += '\n' + line.slice(1);
        continue;
      }
      const legacy = heading === '【场景】' && line.startsWith('场景片段　');
      const label = legacy ? '场景要点' : sheet.fields.find(([name]) => line.startsWith(name + '　'))?.[0];
      if (!label) break;
      current = label;
      values[current] = line.slice(label.length + 1);
    }
    const normalized = heading === '【场景】' ? body.replace('\n场景片段　','\n场景要点　') : body;
    if (formatNote(sheet,values) === normalized) return { sheet,template:sheet.name,values };
  }
  // 旧笔记、自由修订过的字段或未知格式始终按原文编辑。
  return { sheet:sheets.world[0]!,template:'',values:{ 创作笔记:body } };
}

export function noteSummary(direction: Direction, body: string) {
  const { template, values } = parseNote(direction,body);
  return { name:template, text:Object.values(values)[0] ?? body };
}

// 只识别明确的镜号。不要把讨论中提到的“镜头 2 可以再短一点”当成一张分镜表。
const shotHeading = /^(?:镜头|分镜|shot)\s*([0-9一二三四五六七八九十百]+)(?=[\s【（(:：、.\]】|｜—-]|$)/i;
const duration = /^[【（(\s｜|]*([0-9]+(?:\.[0-9]+)?\s*(?:秒|s)|待定)[】）)\s｜|]*/i;
const shotField = /^(画面与动作|画面|动作|景别与机位|景别|机位|运镜|镜头运动|声音|音效|时长)\s*[：:]\s*(.*)$/;

function lineText(raw:string) {
  return raw.trim().replace(/^[#>*\-•\s]+/,'').replaceAll('**','').replace(/^【(镜头|分镜)/,'$1');
}
function shotBody(lines:string[]) {
  const values:Fields = {};
  function add(name:string, text:string) {
    if (text.trim()) values[name] = [values[name],text.trim()].filter(Boolean).join('\n');
  }
  const title = lineText(lines[0]!).replace(shotHeading,'').replace(/^[】.、：:\s]+/,'');
  const match = duration.exec(title);
  if (match) add('时长',match[1]!);
  add('画面与动作',title.replace(duration,'').replace(/^[·｜|：:—-]+/,''));
  for (const raw of lines.slice(1)) {
    const text = lineText(raw);
    const field = shotField.exec(text);
    if (!field) { add('画面与动作',text); continue; }
    const label = field[1]!;
    const key = ['画面','动作'].includes(label) ? '画面与动作' :
      ['景别','机位'].includes(label) ? '景别与机位' :
      label === '镜头运动' ? '运镜' : label === '音效' ? '声音' : label;
    add(key,field[2]!);
  }
  return values;
}

export function splitShots(body:string):Fields[] {
  const lines = body.split(/\r?\n/);
  const starts = lines.flatMap((line,i) => {
    const text = lineText(line);
    if (!shotHeading.test(text)) return [];
    const rest = text.replace(shotHeading,'');
    return !rest.trim() || /^[【（(：:】｜|—.、-]/.test(rest.trim()) || duration.test(rest) ? [i] : [];
  });
  if (!starts.length || starts.length>24) return [];
  const result = starts.map((start,i) => shotBody(lines.slice(start,starts[i+1])));
  return result.every(fields => fields['画面与动作'] || fields['景别与机位'] || fields['运镜'] || fields['声音'])
    ? result : [];
}
