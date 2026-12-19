import type { ChatPersona, TopicPreview } from '@inkframe/shared';

// 状态只引用本次获准的发言。没有另外存一份摘要，重试、换分支、撤回都会重新计算。
type Prior = TopicPreview['history'][number];
type Stance = { turnId:string; kind:'prediction'|'interest'|'opinion' };
type Shared = { turnId:string; kind:'together'|'plan'; sameSpeaker:boolean };
type Habit = 'analysis'|'questions'|'teasing';
export type Rapport = {
  stance?:Stance;
  shared?:Shared;
  avoid:Partial<Record<Habit,boolean>>;
  beat:'switch'|'repair'|'laugh'|'ordinary';
};

// 引语、转述和临时请求不变成以后相处的规矩。
export const unquotedSpeech = (s:string) => s.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|‘[^’]*’/gu,' ');
const newTopic = /^[哎欸诶哦嗯啊，,。\s]*(?:对了[，,。\s]|换个话题|说点别的|先不说这个|不说这个了|聊点别的|说个别的)/;
const preference = /^(?:平时|以后|今后|咱们聊天时|咱俩聊天时|我(?:平时|真的|一直)?(?:不太喜欢|不喜欢|不爱|讨厌|喜欢|希望你|不希望你)|(?:你)?(?:别|不要|不用)(?:老是?|总是?|每次|动不动|一直))/;

function learn(avoid:Rapport['avoid'],message:string) {
  for (const part of unquotedSpeech(message).split(/[。！？!?；;\n]|[，,](?:但(?:是)?|不过|可(?:是)?|只是)/)) {
    const text = part.trim();
    if (!preference.test(text) || /今天|这次|这回|这条|这一?轮|(?:他|她|有人)(?:说|问|让)|别人说|不讨厌|不是不/.test(text)) continue;
    const no = /不(?:太喜欢|喜欢|希望|爱|用|要|想|必)|讨厌|别(?!人|的)/.test(text);
    if (!no && !/可以|喜欢|尽管|希望你/.test(text)) continue;
    if (/分析我|被分析|你.{0,6}分析|替我分析|帮我分析/.test(text)) avoid.analysis = no;
    if (/追问|反问|连着问|问我|提问/.test(text)) avoid.questions = no;
    if (/调侃我|拿我开玩笑|开我玩笑|逗我|跟我开玩笑/.test(text)) avoid.teasing = no;
  }
}

function stanceOf(turn:Prior, persona:ChatPersona):Stance|undefined {
  if (!turn.answer || (turn.personaName ?? '墨团') !== persona.name) return;
  const text = unquotedSpeech(turn.answer);
  const kind = /我(?:还|本来|就|倒|可)?(?:猜(?!错)|赌|押|以为|不信|就知道)|(?:^|[，。！])(?:赌|押)(?=[\p{L}\p{N}])|多半|八成/u.test(text) ? 'prediction' :
    /我.{0,5}(?:想知道|好奇|在等|等你|惦记|想看|想听)|等你.{0,10}(?:回来|消息|发|说)/.test(text) ? 'interest' :
    /我(?:倒|还|更|挺|就|可|觉得|宁愿|偏)?(?:选|喜欢|想要|站|觉得|舍不得|支持|宁可|担心)/.test(text) ? 'opinion' : undefined;
  if (kind) return {turnId:turn.id,kind};
}

export function rapport(context:TopicPreview,persona:ChatPersona):Rapport {
  const avoid:Rapport['avoid'] = {};
  // 跨话题只接收已带来的本人原话。当前对话里明确的偏好优先。
  const remembered = [...(context.recalled ?? [])].sort((a,b)=>(a.at ?? '').localeCompare(b.at ?? ''));
  for (const old of remembered) learn(avoid,old.message);
  for (const t of context.history) learn(avoid,t.message);
  learn(avoid,context.message);
  const now = unquotedSpeech(context.message).trim();
  if (/(?:帮我|替我|给我|请你|你来|你能不能)(?:仔细|好好|认真)?分析|分析一下|分析分析/.test(now)) avoid.analysis = false;
  if (/可以问我|你问吧|你来问|尽管问|问我几个/.test(now)) avoid.questions = false;
  if (/可以(?:拿我开玩笑|逗我)|尽管调侃/.test(now)) avoid.teasing = false;
  const disputed = /哪来的([^，。？！\s]{1,12})/.exec(now)?.[1];
  const correcting = /你.{0,7}(?:看错|记错|听错|说错|搞错|弄错|看岔|瞎编)|我明明说/.test(now) ||
    (disputed && context.history.at(-1)?.answer?.includes(disputed));
  const beat = newTopic.test(now) ? 'switch' : correcting ? 'repair' :
    /哈{2,}|笑死|笑疯|笑得我|绷不住|[😂🤣]/u.test(now) ? 'laugh' : 'ordinary';
  const state:Rapport = {avoid,beat};
  if (beat === 'switch') return state;
  // 近处的共同话头和角色自己的立场各留一条。旧话只是候选，是否有下文由这轮语义决定。
  for (const t of context.history.slice(-6)) {
    const text = unquotedSpeech(t.message).trim();
    if (newTopic.test(text) || t.correction) {
      delete state.stance;
      delete state.shared;
    }
    if (!t.answer || t.waiting || t.reports) continue;
    const stance = stanceOf(t,persona);
    if (stance) state.stance = stance;
    const sameSpeaker = (t.personaName ?? '墨团') === persona.name;
    if (/咱俩|咱两个|咱两个人|咱们|你和我|我和你|咱仨/.test(text)) {
      state.shared = {turnId:t.id,kind:'together',sameSpeaker};
    } else if (/我(?:明天|下次|回头|打算|准备|等会儿)|(?:明天|下次|回头|等会儿).{0,6}我|说好了|一言为定/.test(text)) {
      state.shared = {turnId:t.id,kind:'plan',sameSpeaker};
    }
  }
  return state;
}

// 只有程序生成的分寸提示进入 system，原话及其说话人始终留在原来的消息位置。
export function rapportDirection(state:Rapport) {
  const lines:string[] = [];
  if (state.avoid.analysis) lines.push('朋友平时反感被分析，聊眼前的事，不解读他本人。');
  if (state.avoid.questions) lines.push('朋友不爱被追问，别用问题收尾。');
  if (state.avoid.teasing) lines.push('朋友不爱被调侃，不拿他开玩笑。');
  if (state.beat === 'switch') lines.push('已经换了话题，之前的事先放下。');
  else if (state.beat === 'repair') lines.push('对照原话看是不是你弄错了。说错就认，朋友笑你也接得住，别再重复原问题。');
  else {
    if (state.stance || state.shared) lines.push('标出的旧话只是线索。先看新消息改变了什么。正好有关时，让人听出你也在这段关系里，没关系就放下。');
    if (state.stance?.kind === 'prediction') lines.push('你之前猜的到底是哪件事？只在它真有了结果时接回来。别把后来另一件事算进输赢。');
    if (state.shared?.kind === 'together') lines.push(state.shared.sameSpeaker
      ? '如果你俩之前一起说笑或出过糗，眼下这个变化可能连你也有份。你们都懂的不用讲明白。'
      : '朋友和之前的角色说过这件事。你也知道，但别把那位的猜测说成你自己的。');
    if (state.beat === 'laugh') lines.push('朋友已经把最好笑的部分说完了。你俩都知道的前因后果就省了。笑出来也可以直接发。');
  }
  return lines.join('\n');
}
