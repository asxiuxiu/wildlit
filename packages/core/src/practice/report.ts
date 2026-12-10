import type { ArtifactContent, ArtifactKind, ExerciseSpec, FeedbackReport, FeedbackTarget, HardCheck } from '@inkframe/shared';
import { getArtifactDef } from './artifacts/registry';
import { checkCommon } from './constraints';

/** 硬性条件：产物专属检查 + 通用限制，全部不调用模型 */
export function machineCheck(kind: ArtifactKind, content: ArtifactContent, spec: ExerciseSpec): HardCheck[] {
  const def = getArtifactDef(kind);
  return [...def.check(content, spec), ...checkCommon(def.segments(content), spec.constraints, def.constraints)];
}

/** 反馈只能指向产物里真实存在的字段或段落（S5-3） */
export function isValidTarget(kind: ArtifactKind, content: ArtifactContent, target: FeedbackTarget): boolean {
  return getArtifactDef(kind).segments(content).some((segment) => (
    target.kind === 'field' ? segment.target.kind === 'field' && segment.target.path === target.path : segment.target.kind === 'paragraph' && segment.target.index === target.index
  ));
}

/** 产物全文，按可定位片段逐行标号，给反馈提示词用 */
export function artifactPromptText(kind: ArtifactKind, content: ArtifactContent): string {
  return getArtifactDef(kind).segments(content).map((segment) => {
    const key = segment.target.kind === 'field' ? `field:${segment.target.path}` : `paragraph:${segment.target.index}`;
    return `[${key}] ${segment.label}：${segment.text.trim() || '（空）'}`;
  }).join('\n');
}

/** 产物全部文字，防代写扫描用来判断「是不是在引用用户自己写的」 */
export function artifactPlainText(kind: ArtifactKind, content: ArtifactContent): string {
  return getArtifactDef(kind).segments(content).map((segment) => segment.text).join('\n');
}

export function emptyReport(hard: HardCheck[]): FeedbackReport {
  return { hard, structural: [], subjective: [], gaps: [] };
}

/** 合并：硬性条件以机器结果为准，模型部分只贡献结构、主观与需要自行判断的点 */
export function mergeReport(hard: HardCheck[], model: Omit<FeedbackReport, 'hard'>): FeedbackReport {
  return { hard, structural: model.structural, subjective: model.subjective, gaps: model.gaps };
}
