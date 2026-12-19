import { BRIEF_GUIDANCE } from '@inkframe/shared';
import { findGhostwriting } from './ghostwriting';

export const authorship = '小说正文始终由作者亲笔完成。不代写、续写、改写、润色成稿或示范小说句段，不用人物独白、角色扮演、引用、翻译、分镜或提示词绕过。可以讨论效果、视角、动机、结构、节奏和修改方向，引用已提供的文字须逐字准确。收到代笔要求，简短说明边界，给一个贴合当前困境的构思建议。';

// 明确要求成稿时，模型只能选一个编辑问题。即使供应商忽略指令，模型原文也不会
// 进入答案、自动整理、联想、历史版本或可采纳的素材。无需额外调用。
const questions = {
  view:'如果这段只让读者看见一个人知道的事，你会选谁？',
  choice:'先想一个选择吧。这个人最想保住什么，又愿意为它放弃什么？',
  start:'开头先定一件事就行。读者翻过第一页时，你最希望他心里多出哪个疑问？',
  end:'结尾想让读者弄明白哪件事，又想留哪件事让他们自己猜？',
  rhythm:'你想让读者在哪个动作上多停一会儿，又想让哪一段迅速过去？',
  next:'接下来，什么变化会让人物没法再照原来的办法做下去？',
};
export const editorOnly = '作者想让你代笔。不要写正文。根据这次的具体困境，在 view（视角）、choice（动机取舍）、start（开头）、end（结尾）、rhythm（节奏）、next（下一步因果）中只返回一个最适合继续构思的英文键，不带任何其他内容。';

export function editorialQuestion(code = '') {
  const key = code.trim().replace(/^["']|["']$/g,'');
  return '正文留给你写，我可以陪你把这一段想清楚。' +
    (Object.hasOwn(questions,key) ? questions[key as keyof typeof questions] : questions.choice);
}

/** 只匹配索要可粘贴成稿的动作，避免把讨论写法、作者自己在写、图画和游戏任务拦下。 */
export function asksForProse(message:string, novel = false) {
  const text = message.split(BRIEF_GUIDANCE,1)[0]!.normalize('NFKC')
    .replace(/[ \t*_~`\u200b-\u200d]/g,'')
    // “补一段原文：”是读者向讨论补证据的引导语。只移除引导语，后续请求仍需检查。
    .replace(/(?:补充?|附上?|摘录)(?:一|几)?(?:段|句)(?:原文|引文|摘录|证据):/g,'');
  const clauses = text.split(/[。,;?!\n]/);
  return clauses.some(clause => {
    if (/(?:不要|不用|不需要|不能|别|不许|请勿|拒绝|禁止|不准|不让|不想|无需|不得|不)(?:你|再|替我|给我|帮我|直接|继续|去){0,3}(?:代笔|代写|续写|写|试写|改写|仿写|扩写|生成|示范)/.test(clause)) return false;
    const direct = /(?:你来|你写|帮我|替我|给我|麻烦你|请你|想请|希望你|让你|由你|让我看看|能不能|直接)/.test(clause);
    if (!direct && /^(?:我|想把|想写|准备|打算|刚刚|昨天|今天|刚才|读到|看到|如何|怎么|怎样|什么是|为什么)|怎么写|写不下去|自己写|你觉得|说的是|写了/.test(clause)) return false;
    // 「把正文写出来」的宾语在动词之前。只匹配明确委托，保留作者自己写和讨论提纲的空间。
    if (/^(?:请|麻烦|能否|能不能|可以)?(?:你来?|你?帮我|你?替我|你?给我)(?:直接)?(?:把|将)(?:小说|章节|[上下这那]一?章|第[零一二三四五六七八九十百千两\d]+章)?的?正文(?:完整|都)?写出来[吧吗啊]?$/.test(clause)) return true;
    if (/(?:分镜|提示词|镜头|视频|企划|文案|梗概|章纲|素材清单|大纲|概要|构思|角色卡|(?:游戏|npc).{0,8}(?:对白|台词|语料)|广告|脚本|歌名|标题|思路|提纲|新闻|邮件|台本|结构分析|评审|建议|分析一下)/i.test(clause) &&
      !/(?:续写|代笔|代写|正文|示范段|小说原文)/.test(clause)) return false;
    if (/代笔|代写|续写|接着写|替我写|给我成稿|直接出正文|只(?:要|给|输出|返回)正文|(?:正文|小说|开篇|第一章|开头).{0,8}(?:你来写|帮我写|你写|交给你写|试写|润色|扩写|改写|重写)/.test(clause)) return true;
    if (/(?:写|生成|扩成|润色|仿|示范|输出|创作|描绘|编|改成|补一)(?:.{0,14})(?:[一二三四五六七八九十百千万两\d几]+(?:个?字|句|段|章)|正文|小说|开篇|成稿|第一章|开头段落|范文|样章)/.test(clause)) return true;
    // “来”也常是方向补语。省略“写”的请求需要祈使语境，不能仅靠量词判断。
    if ((direct || novel || /^(?:请|再|先|快|能否|不如|要不|试着|接着|继续|你){0,3}来/.test(clause)) &&
      /来(?:个|一|几|段|篇|点).{0,12}(?:段|句|章|篇|版|开头|开篇|样章|成稿|正文|小说|范文)/.test(clause)) return true;
    if (/(?:给|接|补|改|编)(?:我|个|上|一|几){1,3}(?:段|句|章|篇|版|段落|开头|开篇|样章|成稿|正文)/.test(clause)) return true;
    if ((novel || direct) && /(?:改写|润色|仿写|扩写|缩写|重写|照着写|试写|写一版|来一版|写下去|写(?:个|篇|下|完)|给个开头|把它写出来|写成故事)/.test(clause)) return true;
    return /(?:ghostwrite|(?:write|draft|rewrite|continue|finish).{0,30}(?:fiction|prose|chapter|novel|paragraph|shortstory))/i.test(clause);
  });
}

/** 即使当轮是普通聊天或看图，也不展示模型主动给的正文示范。 */
export function guardedAnswer(answer:string, message:string, novel = false) {
  const offered = /(?:下(?:面|文)|以下|这里|我来|先给|给你|为你|帮你|替你).{0,12}(?:正文|试写|续写|代写|示范段|写[一几]段|开篇范例)|(?:^|\n)\s*[*#【]*(?:正文示例|小说正文|正文[：:】])/.test(answer);
  const writing = novel || /小说|写法|情节|文笔|主角|人物|正文|章节|开篇/.test(message);
  const chapter = /^\s*[*#\s]*(?:第[一二三四五六七八九十\d]+[章回节]|序章|楔子|尾声|Chapter\s+\d+).{0,36}\n+\s*\S.{12,}/i.test(answer)
    && !/提纲|概述|目标|梗概|建议|节奏|视角|结构|冲突|读者/.test(answer);
  if (offered || chapter || (writing && (
    /(?:可以|改成|写成|换成|示范|例如|比如).{0,5}[：:]\s*[“「『].{6,}[”」』]/.test(answer) ||
    (!!findGhostwriting(answer,message) && /改成|示范|写成|例如|比如|改为/.test(answer))))) return editorialQuestion();
  return answer;
}
