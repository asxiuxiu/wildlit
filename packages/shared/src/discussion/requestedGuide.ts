import type { TopicTurn } from '../schemas/topic';

type Guide = NonNullable<TopicTurn['guide']>;

// 先尊重本轮的暂停和日常交流。聊天里明确点名要一份设计，只为当轮提供专业帮助，
// 不在后台升级话题，也不根据模型输出或旧聊天擅自改变下一轮的方向。
export function requestedGuide(turn:TopicTurn): Guide | undefined {
  if (turn.mode === 'quiet' || turn.mode === 'listen') return;
  const text = turn.message;
  if (/先放放|先不做|不聊创作|别引导|先聊别的|先不聊|随便聊|换个话题|先停一下/.test(text)) return;
  if (turn.guide) return turn.guide;
  if (!/(?:想|请|帮|做|拍|改|生成|规划|整理|设计|写|给|分成|怎么|试试|变成)/.test(text)) return;
  if (/(?:不要|不想|别|先不|不用|不做|不考虑).{0,6}(?:分镜|视频|游戏|图|小说)/.test(text)) return;
  // 从对话进入创作始终由作者主动触发。多种表达比较时仍由同一位朋友接话。
  const aims: [Guide,RegExp][] = [
    ['video',/(?:分镜|运镜|首尾帧|镜头脚本|短片|视频提示词|拍成.{0,6}视频)/],
    ['image',/(?:概念图|生图|绘图|画图|图像提示词|文生图|一幅画)/],
    ['game',/(?:游戏机制|核心玩法|关卡设计|玩家.{0,8}(?:操作|做什么)|(?:变|改|做)成.{0,5}游戏)/],
    ['novel',/(?:小说构思|章节规划|小说大纲|改成.{0,5}小说)/],
  ];
  const match = aims.filter(([,pattern]) => pattern.test(text));
  return match.length === 1 ? match[0]![0] : undefined;
}
