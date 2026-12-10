import type { ExerciseConstraints, ExerciseSpec } from '@inkframe/shared';

export const CONSTRAINT_LABELS: Record<keyof ExerciseConstraints, string> = {
  chapterCount: '章节数',
  maxNodes: '每章节点上限',
  maxChars: '字数上限',
  pov: '视角',
  forbidden: '不使用',
};

export const MATERIAL_LABELS: Record<ExerciseSpec['material'], string> = {
  new: '新主角、新困境（不使用原书人物与设定）',
  same: '沿用原书材料',
};

/** 练习要求逐条列出：材料、限制、参考 */
export function constraintLines(spec: ExerciseSpec): string[] {
  const { constraints } = spec;
  const lines = [MATERIAL_LABELS[spec.material]];
  if (constraints.chapterCount) lines.push(`${constraints.chapterCount} 章结构（每章以「第 N 章」一段开头）`);
  if (constraints.maxNodes) lines.push(`每章 ≤ ${constraints.maxNodes} 个节点`);
  if (constraints.maxChars) lines.push(`总字数 ≤ ${constraints.maxChars} 字`);
  if (constraints.pov) lines.push(`视角：${constraints.pov}`);
  if (constraints.forbidden?.length) lines.push(`不使用：${constraints.forbidden.join('、')}`);
  lines.push(spec.allowReference ? '允许查看原书证据' : '不看原书证据');
  return lines;
}
