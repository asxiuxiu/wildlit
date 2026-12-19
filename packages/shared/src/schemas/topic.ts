import { z } from 'zod';
import { MaterialSchema } from './reflection';
import { PersonaNameSchema } from './persona';
import { ModelRefSchema, ProviderProtocolSchema } from './source';

export const TOPIC_MODES = {
  follow: '顺着聊', listen: '只听我说', perspective: '换个角度', counter: '找反例', reading: '联想文学作品',
  books: '推荐阅读', craft: '看看写法', spark: '给两个局部可能', ask: '只问一个问题', quiet: '先别问了',
} as const;
export const BRIEF_GUIDANCE = '以下是创作材料。保留已定内容，待定部分可以另提可能。新增细节请标为建议。';
export const WORK_KINDS = {
  intent: '创作意图', avoid: '想避开的表达', person: '人物', place: '场景', object: '物件',
  rule: '世界规则', event: '事件', visual: '视觉', sound: '声音',
  novel: '小说设计', video: '镜头设计', game: '游戏玩法',
} as const;
export type WorkKind = keyof typeof WORK_KINDS;
export const IDEA_KINDS = {
  quote: '原话', possibility: '可能', question: '未解问题', premise: '前提', craft: '写法', reading: '库外联想 · 未核对原文',
  clue: '伏笔', reference: '材料参照', correction: '更正', feeling: '感受', ...WORK_KINDS,
} as const;
export const IDEA_STATES = { proposed: '建议', kept: '已留', decided: '已定', parked: '搁置', wrong: '理解有误' } as const;
export const IDEA_RELATIONS = {
  from: '来自', depends: '依赖', causes: '导致', earlier: '先于', other: '另一种可能', opposite: '相反',
  conflict: '可能矛盾', echoes: '呼应', answers: '回应', wants: '向对方寻求', supports: '支持', example: '举例说明', contrasts: '对照',
} as const;
const keys = <T extends Record<string, string>>(obj: T) => z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);
const id = z.string().uuid();
const text = z.string().max(6000).refine(v => !!v.trim());
const branch = z.string().trim().max(80);
const revision = z.number().int().nonnegative();
export const NewsQuerySchema = z.string().trim().min(1).max(60).regex(/^[^\r\n]+$/);
// 只保存公开报道的 HTTPS 直链。实际读取时还会对每一跳做 DNS 校验。
export const NewsUrlSchema = z.string().max(1600).refine(value => {
  if (!/^https:\/\/[a-z0-9.-]+\//i.test(value) || /[\s\\#<>"\x00-\x1f\x7f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.pathname !== '/' && url.hostname.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) &&
      !/\.(?:local|localhost|internal|localdomain|lan|home|arpa|test|invalid|onion|example)$/.test(url.hostname);
  } catch { return false; }
});
export const NewsItemSchema = z.object({
  title: z.string().trim().min(1).max(180), date: z.string().date(), url: NewsUrlSchema,
  snippet: z.string().trim().min(1).max(220).optional(),
  dateApprox: z.literal(true).optional(), read: z.boolean().optional(), partial: z.literal(true).optional(),
}).strict();
export type NewsItem = z.infer<typeof NewsItemSchema>;
export const TopicNewsSchema = z.object({
  query: NewsQuerySchema, items: z.array(NewsItemSchema).min(1).max(4), automatic: z.boolean().optional(),
}).strict();
export type TopicNews = z.infer<typeof TopicNewsSchema>;
export const TopicSourceSchema = z.union([MaterialSchema, z.object({
  kind: z.literal('topic'), id, item: id, roots: z.array(id).optional(), stamp: z.string().max(100), title: z.string().max(200),
  attribution: z.string().max(240), excerpt: z.string().min(1).max(1200),
})]);
export type TopicSource = z.infer<typeof TopicSourceSchema>;
// 用户手动记下的出处没有原文证据，不请求地址，也不作为模型附件。
export const TOPIC_ORIGINS = { book:'书', news:'新闻', video:'视频', other:'其他' } as const;
export const TopicOriginSchema = z.object({
  kind:keys(TOPIC_ORIGINS),
  title:z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/),
  link:z.string().trim().max(2048).refine(value => {
    if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\<>"]/u.test(value)) return false;
    try {
      const url = new URL(value);
      return !!url.hostname && !url.username && !url.password;
    } catch { return false; }
  }).optional(),
}).strict();
export type TopicOrigin = z.infer<typeof TopicOriginSchema>;
const recallRef = z.object({ topicId:id, turnId:id }).strict();
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const RecallRecipientSchema = ModelRefSchema.extend({
  protocol:ProviderProtocolSchema, baseUrl:z.string().url().refine(value => {
    try {
      const url = new URL(value);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }),
}).strict();
export type RecallRecipient = z.infer<typeof RecallRecipientSchema>;
export function sameRecipient(a?: RecallRecipient, b?: RecallRecipient) {
  return !!a && !!b && a.sourceId === b.sourceId && a.modelId === b.modelId &&
    a.protocol === b.protocol && a.baseUrl === b.baseUrl;
}
const options = z.object({
  // 本轮意愿不代替本机对旧话题的授权。请求不能指定旧话或伪造来源。
  recall:z.boolean().optional(),
  // 仅限制已预览的范围。即使客户端自行填写，也不能指定或增加原话。
  recallScope:fingerprint.optional(),
  origin:TopicOriginSchema.optional(),
  guide: z.enum(['novel','image','video','game']).optional(),
  message: text, mode: keys(TOPIC_MODES), branch, organize: z.boolean(), only: z.boolean(), from: id.optional(),
  focus: id.optional(), replyTo: id.optional(), exclude: z.array(id).max(200), sources: z.array(TopicSourceSchema).max(5),
});
export const TopicStartSchema = options.extend({
  previewModel:ModelRefSchema.optional(),
  id, revision, purpose: z.enum(['collect','plan']), planId: id.optional(), turnId: id, chat: z.boolean(),
  note: z.object({
    kind: keys(WORK_KINDS), dependsOn: z.array(id).max(24), fromIdeas: z.array(id).max(24).optional(),
  }).strict().refine(n => new Set([...n.dependsOn,...(n.fromIdeas ?? [])]).size <= 24, '一次最多关联 24 条材料。').optional(),
}).strict().refine(t => !t.note || (t.purpose === 'plan' && !t.chat && !t.organize && !t.sources.length && !t.replyTo),
  '世界设定只能单独记入构思。');
export type TopicStart = z.infer<typeof TopicStartSchema>;
export const TurnSchema = options.extend({
  // 模型本轮主动把话留给作者。没有助手发言，也没有待完成的请求。
  waiting: z.literal(true).optional(),
  recalled:z.array(recallRef).max(4).optional(),
  recallDependencies:z.array(recallRef.extend({stamp:fingerprint})).max(32).optional(),
  replyEndpoint:fingerprint.optional(),
  studioNote: z.literal(true).optional(),
  id, at: z.string(), answer: z.string().max(12000).optional(), model: z.string().max(300).optional(),
  replySourceId: z.string().optional(), personaName: PersonaNameSchema.optional(),
  news: TopicNewsSchema.optional(), newsSuggestion: NewsQuerySchema.optional(), newsFrom: id.optional(),
  newsMiss: z.enum(['empty','offline','unreadable']).optional(),
  chat: z.boolean(), done: z.boolean(), correction: z.boolean(), excluded: z.boolean(), cleared: z.boolean().optional(),
});
export type TopicTurn = z.infer<typeof TurnSchema>;

/** 旧版没有依赖链。清理引用后只剩 cleared，不能把后面的无版本答复重新当成独立材料。 */
export function unverifiedRecallTurns(turns: readonly TopicTurn[]) {
  const uncertain = new Set<string>();
  let inherited = false;
  for (const turn of turns) {
    if ((turn.recalled?.length && !turn.recallDependencies?.length) ||
        (turn.cleared && !turn.replyEndpoint)) inherited = true;
    if (inherited && turn.answer && !turn.replyEndpoint) uncertain.add(turn.id);
  }
  return uncertain;
}
export const IdeaSchema = z.object({
  id, kind: keys(IDEA_KINDS), body: text, origin: z.enum(['author','ai','source']), state: keys(IDEA_STATES),
  turns: z.array(id).min(1), branch, time: branch, check: z.boolean(), touched: z.boolean(), batch: id,
  parent: id.optional(), source: TopicSourceSchema.optional(), blocked: z.boolean().optional(),
  // 只保存原句在来源轮的区间。避免从话题中复制出第二份不可清理的原话。
  adopted: z.object({ at:z.string().datetime(), start:z.number().int().nonnegative(), end:z.number().int().positive() }).optional(),
});
export type Idea = z.infer<typeof IdeaSchema>;
export const TieSchema = z.object({
  id, from: id, to: id, type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600),
  batch: id, touched: z.boolean(), accepted: z.boolean(), branch,
});
export type IdeaTie = z.infer<typeof TieSchema>;
const board = z.object({ ideas: z.array(IdeaSchema), ties: z.array(TieSchema) });
const topicVersion = board.extend({
  id, revision, updatedAt: z.string(), title: z.string().trim().min(1).max(100), purpose: z.enum(['collect','plan']),
  planId: id.optional(), turns: z.array(TurnSchema), paused: z.boolean(), archived: z.boolean(),
  versions: z.array(board.extend({
    revision, at: z.string(), reason: z.string().max(120),
    // at 是旧稿保存时间。新记录同时记下用户实际改动的时刻，旧快照不推算。
    changedAt: z.string().datetime().optional(),
  })),
  question: z.string().max(500), branches: z.array(branch),
  developed: z.object({ at:z.string().datetime(), turnId:id.optional() }).optional(),
  forks: z.array(z.object({ name:branch.min(1), turnId:id, at:z.string().datetime() })).optional(),
});
export const TopicSchema = topicVersion.extend({
  // 冲突副本只供作者回看，不嵌套副本，也不作为独立话题取得回想权限。
  syncConflicts: z.array(topicVersion).optional(),
});
export type Topic = z.infer<typeof TopicSchema>;
export const TopicRequestSchema = z.object({
  revision, turnId: id, task: z.enum(['reply','organize']), sourceId: z.string().min(1), modelId: z.string().min(1),
  persona: z.object({ id:z.string().min(1).max(64), revision:revision.optional() }).strict().optional(),
  newsQuery: NewsQuerySchema.optional(), autoNews: z.boolean().optional(),
}).strict().refine(r => r.task === 'reply' || (r.newsQuery === undefined && !r.autoNews), '仅回复时可以检索新闻')
  .refine(r => !(r.autoNews && r.newsQuery), '请只选一种检索方式');
export type TopicRequest = z.infer<typeof TopicRequestSchema>;
export const TopicActionSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('settings'), title: z.string().trim().min(1).max(100).optional(), paused: z.boolean().optional(),
    archived: z.boolean().optional(), question: z.string().max(500).optional() }),
  z.object({ op: z.literal('branch'), name: branch, remove: z.boolean().optional() }),
  z.object({ op:z.literal('develop'), id:id.optional(), name:branch.min(1).optional() }).strict(),
  z.object({ op:z.literal('adopt'), develop:z.literal(true).optional(), id, speaker:z.enum(['author','ai']), body:text,
    kind:keys(WORK_KINDS), bodies:z.array(text).min(1).max(24) }).strict(),
  z.object({ op: z.literal('exclude'), id, value: z.boolean() }),
  z.object({ op: z.literal('quote'), id, body: text, speaker: z.enum(['author','ai']) }),
  z.object({ op: z.literal('change'), id, state: keys(IDEA_STATES).optional(), body: text.optional(), branch: branch.optional(),
    time: branch.optional(), check: z.boolean().optional(), blocked: z.boolean().optional(), kind: keys(IDEA_KINDS).optional() }),
  z.object({ op: z.literal('compose'), ids: z.array(id).min(1).max(12), bodies: z.array(text).min(1).max(12) }),
  z.object({ op: z.literal('tie'), id, remove: z.boolean(), note: z.string().trim().min(1).max(600).optional() }),
  z.object({ op: z.literal('connect'), from: id, to: id, type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600) }),
  z.object({ op: z.literal('undo'), id }),
  z.object({ op: z.literal('restore'), version: revision }),
  z.object({ op: z.literal('refresh'), id, source: TopicSourceSchema }),
]);
export type TopicAction = z.infer<typeof TopicActionSchema>;
export const TopicEditSchema = z.object({ revision, action: TopicActionSchema });
export const TopicOutputSchema = z.object({
  ideas: z.array(z.object({ kind: keys(IDEA_KINDS), body: text, branch: branch.optional(), time: branch.optional() })).max(6),
  ties: z.array(z.object({ from: z.string(), to: z.string(), type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600) })).max(8),
  revise: z.array(id).max(12).optional(),
});
export type TopicOutput = z.infer<typeof TopicOutputSchema>;
export const TopicPreviewSchema = z.object({
  recallScope:fingerprint.optional(),
  indexing:z.object({ready:revision,total:revision}).optional(),
  recallUnavailable:z.literal(true).optional(),
  recalled:z.array(recallRef.extend({message:z.string().min(1).max(300),at:z.string().optional()})).max(4).optional(),
  history: z.array(z.object({
    id, message: z.string(), answer: z.string().optional(), personaName:PersonaNameSchema.optional(),
    waiting:z.literal(true).optional(),
    correction: z.boolean(), selected: z.literal(true).optional(),
    reports: z.array(NewsItemSchema.omit({ url:true })).max(4).optional(),
  })),
  board: z.array(IdeaSchema.pick({ id: true, body: true, kind: true, state: true, origin: true, branch: true, time: true })),
  materials: z.array(z.object({ title: z.string(), attribution: z.string(), excerpt: z.string() })),
  branch, message: z.string(),
});
export type TopicPreview = z.infer<typeof TopicPreviewSchema>;
export const TopicMemorySchema = z.object({
  enabled: z.boolean(), home: z.boolean(), allowed: z.array(id), hidden: z.array(id),
  // 独立白名单。升级时不能拿旧版仅本机提示的 allowed 代替。
  recall:z.array(id).optional(),
  // 仅在本机明确选择后覆盖现有和以后的对话。例外同时阻止向该话题自动带入旧话。
  recallAll:z.boolean().optional(),
  recallExcluded:z.array(id).optional(),
  recipient:RecallRecipientSchema.optional(),
  revision:revision.optional(),
  dismissed:z.array(recallRef.extend({inTopic:id})).optional(),
}).strict();
export type TopicMemory = z.infer<typeof TopicMemorySchema>;
export function hasRecallScope(memory?: TopicMemory) {
  return !!(memory?.recallAll || memory?.recall?.length);
}
export function recallAllowed(memory: TopicMemory, topicId: string) {
  return memory.recallAll ? !memory.recallExcluded?.includes(topicId) : !!memory.recall?.includes(topicId);
}

// 客户端只指定接收过旧话的那一轮。来源指针与版本都从这条回复读取。
export const RecallHistoryQuerySchema = z.object({ topicId:id, turnId:id }).strict();
export type RecallHistoryQuery = z.infer<typeof RecallHistoryQuerySchema>;
export const RecallHistorySchema = z.array(z.union([
  recallRef.extend({ status:z.literal('available'), at:z.string(), message:z.string().min(1).max(300) }),
  recallRef.extend({ status:z.enum(['unknown','unavailable']) }),
])).max(4);
export type RecallHistory = z.infer<typeof RecallHistorySchema>;

// 使用更新时间与 ID 组成的稳定游标。目录不持有对话、画布或历史版本。
const directoryCursor = TopicSchema.pick({ updatedAt:true, id:true });
export const TopicDirectoryQuerySchema = z.object({
  cursor: directoryCursor.strict().optional(),
  limit: z.number().int().min(1).max(100).optional(),
  scope: z.enum(['active','all','archived','recall']).optional(),
  purpose: TopicSchema.shape.purpose.optional(),
  planId: id.optional(),
  search: z.enum(['title','conversation','trail']).optional(),
  query: z.string().max(6000).optional(),
  linkedTo: id.optional(),
  countIdeas:z.boolean().optional(),
}).strict();
export type TopicDirectoryQuery = z.infer<typeof TopicDirectoryQuerySchema>;
export const TopicDirectoryEntrySchema = TopicSchema.pick({
  id:true, title:true, revision:true, updatedAt:true, purpose:true, archived:true, paused:true,
}).extend({
  branchCount:z.number().int().nonnegative(),
  ideaCounts:z.record(keys(IDEA_KINDS),z.number().int().positive()).optional(),
  hit:z.object({ id, branch, excerpt:z.string().max(110) }).strict().optional(),
}).strict();
export type TopicDirectoryEntry = z.infer<typeof TopicDirectoryEntrySchema>;
export const TopicDirectorySchema = z.object({
  items:z.array(TopicDirectoryEntrySchema).max(100), next:directoryCursor.optional(),
}).strict();
export type TopicDirectory = z.infer<typeof TopicDirectorySchema>;
export const TopicReminderSchema = z.object({
  topic:TopicSchema.pick({id:true, title:true, purpose:true, revision:true}),
  idea:IdeaSchema.pick({id:true,body:true,origin:true}),
}).strict();
export type TopicReminder = z.infer<typeof TopicReminderSchema>;

// 手工取材分页到具体一轮或一张卡，长话题也不必一次返回全部原话。
const excerptCursor = directoryCursor.extend({ position:revision }).strict();
export const TopicExcerptQuerySchema = z.object({
  kind:z.enum(['citation','inspiration']),
  current:id.optional(), query:z.string().max(6000), cursor:excerptCursor.optional(),
}).strict();
export type TopicExcerptQuery = z.infer<typeof TopicExcerptQuerySchema>;
export const TopicExcerptsSchema = z.object({
  items:z.array(z.object({
    topic:TopicReminderSchema.shape.topic, id, origin:IdeaSchema.shape.origin.optional(),
    body:text, at:z.string(), name:z.string().max(100),
  }).strict()).max(20),
  next:excerptCursor.optional(),
}).strict();
export type TopicExcerpts = z.infer<typeof TopicExcerptsSchema>;
