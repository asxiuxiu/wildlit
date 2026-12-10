import type { ArtifactContent, ArtifactKind, FeedbackTarget } from '@inkframe/shared';
import { artifactPlainText, isValidTarget } from '@inkframe/core';
import type { ModelFeedback } from './feedbackPrompt';

/**
 * 防代写第二层（S5 §4.4）：反馈里出现 ≥ 40 字的连续中文、又不是在引用用户自己写的，判为代写，整条丢弃。
 * 同时丢弃 target 指向产物里不存在的位置的条目（S5-3：反馈不能只给结论不给位置）。
 *
 * 「连续中文」按两种形态找：
 * - 引号（「」“”『』）里或「改成 / 写成 / 例如」冒号后的一串中文（汉字与中文标点），含 ≥ 40 个汉字——示范句的常见写法；
 * - 引号外不被任何标点、数字、空格打断的 ≥ 40 个汉字。
 * 片段去掉空白后若是用户产物的子串，算引用关系，不判违规。
 */

export const GHOSTWRITE_HAN_MIN = 40;

const HAN = /\p{Script=Han}/gu;
const QUOTED = /「([^」]*)」|“([^”]*)”|『([^』]*)』/g;
const SUGGESTION = /(?:改成|改为|写成|换成|示范|例如|比如)[：:]\s*([\p{Script=Han}，。、；：！？…—“”「」『』\s]+)/gu;
const BARE_RUN = new RegExp(`\\p{Script=Han}{${GHOSTWRITE_HAN_MIN},}`, 'u');

const hanCount = (text: string): number => (text.match(HAN) ?? []).length;
const squash = (text: string): string => text.replace(/\s+/g, '');

/** 返回违规片段；没有违规返回 null */
export function findGhostwriting(text: string, artifactText: string): string | null {
  const artifact = squash(artifactText);
  const fromArtifact = (fragment: string): boolean => {
    const value = squash(fragment);
    return value.length > 0 && artifact.includes(value);
  };
  for (const match of text.matchAll(QUOTED)) {
    const inner = match[1] ?? match[2] ?? match[3] ?? '';
    if (hanCount(inner) >= GHOSTWRITE_HAN_MIN && !fromArtifact(inner)) return inner;
  }
  for (const match of text.matchAll(SUGGESTION)) {
    const fragment = (match[1] ?? '').replace(/[「」“”『』]/g, '');
    if (hanCount(fragment) >= GHOSTWRITE_HAN_MIN && !fromArtifact(fragment)) return fragment;
  }
  const bare = BARE_RUN.exec(text.replace(QUOTED, ' '));
  if (bare && !fromArtifact(bare[0])) return bare[0];
  return null;
}

export interface GuardViolation {
  kind: 'ghostwrite' | 'no_target';
  section: 'structural' | 'subjective' | 'gaps';
  excerpt: string;
}

export function guardFeedback(feedback: ModelFeedback, kind: ArtifactKind, content: ArtifactContent): { feedback: ModelFeedback; violations: GuardViolation[] } {
  const artifactText = artifactPlainText(kind, content);
  const violations: GuardViolation[] = [];
  const keep = (section: 'structural' | 'subjective', target: FeedbackTarget, parts: Array<string | undefined>): boolean => {
    for (const part of parts) {
      if (!part) continue;
      const hit = findGhostwriting(part, artifactText);
      if (hit) { violations.push({ kind: 'ghostwrite', section, excerpt: hit.slice(0, 200) }); return false; }
    }
    if (!isValidTarget(kind, content, target)) {
      violations.push({ kind: 'no_target', section, excerpt: (parts[0] ?? '').slice(0, 200) });
      return false;
    }
    return true;
  };
  return {
    feedback: {
      structural: feedback.structural.filter((item) => keep('structural', item.target, [item.observation, item.evidence])),
      subjective: feedback.subjective.filter((item) => keep('subjective', item.target, [item.observation, item.note])),
      gaps: feedback.gaps.filter((gap) => {
        const hit = findGhostwriting(gap, artifactText);
        if (hit) violations.push({ kind: 'ghostwrite', section: 'gaps', excerpt: hit.slice(0, 200) });
        return !hit;
      }),
    },
    violations,
  };
}
