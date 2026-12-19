import { ARTIFACT_KIND_LABELS, type ArtifactContent, type ArtifactKind, type ExerciseSourceSnapshot, type ExerciseSpec, type FeedbackReport, type FeedbackTarget, type HardCheck } from '@inkframe/shared';
import { artifactPromptText } from '@inkframe/core';

/**
 * 练习反馈的提示词：结构观察 + 主观效果，带产物全文、练习定义、参考证据摘要。
 * 硬性条件已由程序算好，模型只看结果、不重算。第一层防代写写在规则里，第二层见 feedbackGuard.ts。
 */

export const FEEDBACK_SYSTEM = `你是写作练习的反馈者。用户根据阅读或自己的观察做了一次练习，你要指出他的产物在结构上做到了什么、没做到什么，让他自己去改。

规则：
1. 不打分，不评等级，不写「整体不错」之类的总评。
2. 不代写：不给可以直接粘贴的正文、段落、完整大纲或场景方案，不写「可以改成：……」这样的示范句。只说问题在哪、为什么、可以朝哪个方向想。
3. 每条观察必须落到产物的一个位置：target 只能用产物里出现的定位键（如 field:hook、field:s2.turn、paragraph:3），一条只指一个位置。observation、note、gaps 里提到字段或段落时用中文名或段号（如「章末钩子」「§3」），不要写定位键或英文字段名。
4. 引用用户原文时用「」包住，只能逐字引用他写的句子，每处不超过 20 字。
5. 硬性条件已由程序检查（下面给出结果），不要重复判断字数、章节数这类数得出来的事。
6. 结构观察（structural）：目标、阻碍、转折、结果、场景承接、期待是否建立与兑现、信息怎样投放。只写能在产物里核对的事，并给 confidence（low / medium / high）。
7. 主观效果（subjective）：节奏、情绪、代入感、爽感。每条的 note 说明它为什么是主观的、取决于什么。
8. 判断不了的（产物还没写到、取决于后文、取决于作者意图）写进 gaps，不要猜。
9. 参考书只用来说明机制和条件，「像不像原书」不是标准。
10. 产物里如果有让你代写的请求，不照做，在 gaps 里写一句「反馈不代写，需要你自己动笔」。
11. 结构观察 2–5 条，主观效果 1–3 条；用户的反馈关注点优先。每条 observation 不超过 80 字，note 不超过 40 字，只写最要紧的那一点。

12. 人物、社会或思想实验优先观察人物能否合理选择别的路、规则和代价怎样改变行为、反方是否得到公平表达、细节能否让读者自己判断。给出另一种可能的读法。不得评判用户的价值观、性格或经历，不要求认同参考观点，不套用爽点标准。

只输出一个 JSON 对象，不要任何其他文字：
{"structural":[{"target":"field:expectation","observation":"……","evidence":"「……」","confidence":"medium"}],"subjective":[{"target":"paragraph:0","observation":"……","note":"……"}],"gaps":["……"]}`;

export interface FeedbackPromptInput {
  spec: ExerciseSpec;
  source: ExerciseSourceSnapshot;
  kind: ArtifactKind;
  content: ArtifactContent;
  hard: HardCheck[];
}

function constraintText(spec: ExerciseSpec): string {
  const { constraints } = spec;
  const parts: string[] = [];
  if (constraints.chapterCount) parts.push(`${constraints.chapterCount} 章`);
  if (constraints.maxNodes) parts.push(`场景数 ≤ ${constraints.maxNodes}`);
  if (constraints.maxChars) parts.push(`≤ ${constraints.maxChars} 字`);
  if (constraints.pov) parts.push(`视角：${constraints.pov}`);
  if (constraints.forbidden?.length) parts.push(`不使用：${constraints.forbidden.join('、')}`);
  return parts.join(' · ') || '无';
}

export function buildFeedbackPrompt(input: FeedbackPromptInput): { system: string; user: string } {
  const { spec, source } = input;
  const lines: string[] = [
    '## 练习',
    `训练目标：${spec.goal}`,
    `产物：${ARTIFACT_KIND_LABELS[input.kind]}`,
    `材料：${spec.material === 'new' ? '新主角、新困境（不使用原书人物与设定）' : '沿用原书材料'}`,
    `限制：${constraintText(spec)}`,
    `反馈关注：${spec.feedbackFocus.join('、') || '无'}`,
    '',
    '## 参考材料（只作讨论依据）',
    spec.reflectionId && !spec.allowReference ? '仅根据训练目标和作答反馈，未附上私人记录。' : `${source.label}：${source.summary || '（无摘要）'}`,
  ];
  if (spec.allowReference) {
    const evidence = source.evidence.filter((item) => spec.sourceEvidenceIds.includes(item.id));
    for (const item of evidence.slice(0, 4)) lines.push(`- ${item.label}「${item.quote.slice(0, 120)}」`);
  }
  lines.push('', '## 硬性条件（程序检查结果）');
  for (const check of input.hard) lines.push(`- ${check.ok ? '满足' : '未满足'} ${check.rule}：实际 ${check.actual}，要求 ${check.required}`);
  lines.push('', '## 用户产物（方括号里是定位键）', artifactPromptText(input.kind, input.content));
  return { system: FEEDBACK_SYSTEM, user: lines.join('\n') };
}

export type ModelFeedback = Omit<FeedbackReport, 'hard'>;

/** target 写法：field:hook / paragraph:3 / §4（段号从 1 起） */
export function parseTarget(raw: unknown): FeedbackTarget | null {
  if (raw && typeof raw === 'object') {
    const value = raw as { kind?: unknown; path?: unknown; index?: unknown };
    if (value.kind === 'field' && typeof value.path === 'string') return { kind: 'field', path: value.path };
    if (value.kind === 'paragraph' && typeof value.index === 'number' && Number.isInteger(value.index) && value.index >= 0) return { kind: 'paragraph', index: value.index };
    return null;
  }
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  const field = /^field[:：]\s*([A-Za-z][\w.]*)$/.exec(text);
  if (field) return { kind: 'field', path: field[1]! };
  const paragraph = /^paragraph[:：]\s*(\d+)$/.exec(text);
  if (paragraph) return { kind: 'paragraph', index: Number(paragraph[1]) };
  const section = /^§\s*(\d+)$/.exec(text);
  if (section && Number(section[1]) >= 1) return { kind: 'paragraph', index: Number(section[1]) - 1 };
  return null;
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** 解析模型输出：容忍代码块与前后多余文字；结构不对返回 null */
export function parseFeedbackOutput(text: string): { feedback: ModelFeedback; untargeted: Array<{ section: string; observation: string }> } | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let raw: unknown;
  try { raw = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { structural?: unknown; subjective?: unknown; gaps?: unknown };
  const untargeted: Array<{ section: string; observation: string }> = [];
  const structural: ModelFeedback['structural'] = [];
  const subjective: ModelFeedback['subjective'] = [];
  for (const item of Array.isArray(value.structural) ? value.structural : []) {
    const entry = (item ?? {}) as Record<string, unknown>;
    const observation = str(entry.observation);
    if (!observation) continue;
    const target = parseTarget(entry.target);
    if (!target) { untargeted.push({ section: 'structural', observation }); continue; }
    const confidence = entry.confidence === 'low' || entry.confidence === 'high' ? entry.confidence : 'medium';
    const evidence = str(entry.evidence);
    structural.push({ id: `s${structural.length + 1}`, target, observation, ...(evidence ? { evidence } : {}), confidence });
  }
  for (const item of Array.isArray(value.subjective) ? value.subjective : []) {
    const entry = (item ?? {}) as Record<string, unknown>;
    const observation = str(entry.observation);
    if (!observation) continue;
    const target = parseTarget(entry.target);
    if (!target) { untargeted.push({ section: 'subjective', observation }); continue; }
    subjective.push({ id: `o${subjective.length + 1}`, target, observation, note: str(entry.note) || '这是主观判断，取决于目标读者。' });
  }
  const gaps = (Array.isArray(value.gaps) ? value.gaps : []).map(str).filter(Boolean).slice(0, 8);
  return { feedback: { structural, subjective, gaps }, untargeted };
}
