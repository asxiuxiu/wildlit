import type { ArtifactKind, ExerciseConstraints, ExerciseSpec } from '@inkframe/shared';
import { registeredArtifactKinds } from './artifacts/registry';

/**
 * 练习默认值推导：由镜头 exerciseHooks + 节点类型给出训练目标、产物、限制、反馈关注，用户都能改。
 * 纯函数，不调用模型；AI 建议练习是 P1（PRAC-030），不在这里。
 */

export interface DraftSourceNode {
  type: string;
  typeLabel: string;
  title: string;
  attrs: Record<string, unknown>;
}

export interface DraftInput {
  lens: { name: string; exerciseHooks?: { artifactKinds: string[]; feedbackFocus: string[] } };
  nodes: DraftSourceNode[];
  /** 从用户结论出发时的结论正文 */
  conclusion?: string;
  evidenceIds: string[];
}

export interface DerivedDraft {
  title: string;
  spec: ExerciseSpec;
  artifactKinds: ArtifactKind[];
  constraintsByKind: Partial<Record<ArtifactKind, ExerciseConstraints>>;
  derivedFrom: string;
}

const GOALS: Record<string, (title: string) => string> = {
  inner_tension: (title) => `从「${title}」出发，换个身份和资源条件，让角色在一次分配中同时显出两种矛盾的愿望，不解释心理。`,
  bond: (title) => `从「${title}」出发，改写双方依赖的资源，用一次请求和拒绝让亲密与怨恨同时成立。`,
  social_order: (title) => `从「${title}」出发，换到连载故事的世界，重设稀缺资源与分配规则，让承担代价的人有理由维护它。`,
  lived_detail: (title) => `从「${title}」出发，换一个职业和时代，用一笔省掉的开销和一件舍不得丢的物品表现处境变化。`,
  open_question: (title) => `从「${title}」出发，给同一个问题安排两种有说服力的立场，让双方都为自己的理由付出代价。`,
  story_choice: (title) => `从「${title}」出发，反过来挑战原判断，改变一条世界规则，写出选择、连载中延迟显现的后果与读者可能的质疑。`,
  subtext: (title) => `从「${title}」出发，不点破情绪，让一个日常物件在两场戏中的不同用法透露关系变化。`,
  perspective: (title) => `从「${title}」出发，换成原先沉默的人讲述，分两次揭露一个事实，保留能让读者怀疑叙述者的细节。`,
  opening_mode: (title) => `换一个新主角和新处境，重建「${title}」这种开篇：第一段就把读者按进故事，不先交代背景`,
  protagonist_setup: () => '在新故事里设计主角登场：让读者第一眼知道他最要紧的一点，其余先藏着',
  desire_conflict: () => '给新主角建立一个具体的欲望和挡住它的困境，写清失败会失去什么',
  first_conflict: () => '在新情境中设计第一个冲突：写清由谁触发、怎样一步步升级',
  info_delivery: () => '把新世界的一条规则嵌进动作里透露，不停下来讲解',
  expectation: (title) => `在新开篇里建立一个像「${title}」这样的期待：让读者到章末最想知道一件事`,
  chapter_hook: () => '为新开篇的第一章写出章末钩子，留下一个没有回答的问题',
  chapter_outline: (title) => `换人物和题材，设计一章像「${title}」这样推进的戏：写清每场戏的目标、阻碍、转折和结果`,
  scene: (title) => `在新情境里写一场像「${title}」这样的戏：目标、阻碍、转折、结果都要落到具体人和事`,
  finding: (title) => `在新材料里检验「${title}」：写出它描述的效果，看换了人物和处境是否仍然成立`,
};

const FOCUS: Record<string, string[]> = {
  opening_mode: ['开篇方式', '信息投放'],
  protagonist_setup: ['主角登场', '信息投放'],
  desire_conflict: ['欲望与困境', '首个冲突'],
  first_conflict: ['首个冲突', '冲突升级'],
  info_delivery: ['信息投放', '节奏'],
  expectation: ['期待链', '章末钩子'],
  chapter_hook: ['章末钩子', '期待链'],
  chapter_outline: ['章内推进', '场景承接'],
  scene: ['场景目标', '转折', '结果'],
};

const FOCUS_MAX = 5;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export function deriveExerciseDraft(input: DraftInput): DerivedDraft {
  const implemented = registeredArtifactKinds();
  const declared = (input.lens.exerciseHooks?.artifactKinds ?? []).filter((kind): kind is ArtifactKind => implemented.includes(kind as ArtifactKind));
  // 镜头声明的优先排前面，其余已实现的产物也可选
  const artifactKinds = [...declared, ...implemented.filter((kind) => !declared.includes(kind))];
  const first = input.nodes[0];
  const usesGoldenFinger = input.nodes.some((node) => node.attrs['mode'] === '金手指');
  const forbidden = usesGoldenFinger || declared[0] !== 'opening' ? [] : ['金手指'];
  const constraintsByKind: DerivedDraft['constraintsByKind'] = {
    opening: { maxChars: 1500, forbidden },
    prose: { chapterCount: 1, maxChars: 3000, forbidden },
    scene_list: { maxNodes: 6, maxChars: 2000, forbidden },
  };

  let goal: string;
  let title: string;
  if (input.conclusion) {
    goal = `检验你的判断「${clip(input.conclusion.replace(/\s+/g, ' ').trim(), 40)}」：在新材料里写出它描述的效果，看它是否成立`;
    title = `检验结论 · ${clip(input.conclusion.trim(), 16)}`;
  } else if (input.nodes.length > 1) {
    const sceneLike = input.nodes.every((node) => node.type === 'scene' || node.type === 'chapter_outline');
    goal = declared[0] === 'prose' ? '从这些材料里各选一个有张力的细节，换一个题材，让两种立场在人物的选择与后果中相遇。' : `组合${input.nodes.map((node) => `「${node.typeLabel}」`).join('')}的写法，完成${sceneLike ? '一段连续的场景' : '一个新开篇'}`;
    title = `组合练习 · ${input.nodes.map((node) => node.typeLabel).join(' + ')}`;
  } else if (first) {
    goal = (GOALS[first.type] ?? ((name: string) => `在新情境中重建「${name}」背后的写法`))(first.title);
    title = `${first.typeLabel} · ${first.title}`;
  } else {
    goal = '在新情境中练习这一写法';
    title = '练习';
  }

  const focus: string[] = [];
  for (const node of input.nodes) for (const item of FOCUS[node.type] ?? []) if (!focus.includes(item)) focus.push(item);
  for (const item of input.lens.exerciseHooks?.feedbackFocus ?? []) if (!focus.includes(item)) focus.push(item);

  const artifactKind = artifactKinds[0] ?? 'opening';
  const typeNames = [...new Set(input.nodes.map((node) => node.typeLabel))].map((label) => `「${label}」`).join('');
  return {
    title: clip(title, 60),
    spec: {
      goal,
      artifactKind,
      material: 'new',
      constraints: constraintsByKind[artifactKind] ?? {},
      feedbackFocus: focus.slice(0, FOCUS_MAX),
      allowReference: true,
      sourceEvidenceIds: input.evidenceIds,
    },
    artifactKinds,
    constraintsByKind,
    derivedFrom: `镜头「${input.lens.name}」的练习设置${typeNames ? ` + 节点类型${typeNames}` : ''}${input.conclusion ? ' + 你的结论' : ''}`,
  };
}
