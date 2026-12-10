import type { ZodType } from 'zod';
import type { ArtifactContent, ArtifactKind, ComparisonItem, ExerciseConstraints, ExerciseSpec, FeedbackTarget, HardCheck } from '@inkframe/shared';
import type { Segment } from '../constraints';

/**
 * 一种产物的全部差异都在这里：内容格式、空白判定、可定位片段、专属检查。
 * 版本、比较、提交、反馈只认这个接口（S5 §一、PRAC-052）。
 */
export interface ArtifactDef<C extends ArtifactContent = ArtifactContent> {
  kind: ArtifactKind;
  label: string;
  schema: ZodType<C>;
  /** 作答开始时的空白内容 */
  empty: () => C;
  /** 防预填：是否仍是空白（S5 §2.3） */
  isEmpty: (content: C) => boolean;
  /** 这种产物能做机器校验的限制项；创建面板只显示这些 */
  constraints: ReadonlyArray<keyof ExerciseConstraints>;
  /** 展开成可定位片段：反馈的 target 只能指向这些 */
  segments: (content: C) => Segment[];
  /** 产物专属的硬性条件（字段完整、章节数等），通用限制由 constraints.ts 处理 */
  check: (content: C, spec: ExerciseSpec) => HardCheck[];
  /** 版本比较：结构产物按字段路径，文本按段落（S6 §2） */
  compare: (left: C, right: C) => ComparisonItem[];
}

export const sameTarget = (a: FeedbackTarget, b: FeedbackTarget): boolean =>
  a.kind === 'field' ? b.kind === 'field' && a.path === b.path : b.kind === 'paragraph' && a.index === b.index;
