import type { ArtifactContent, ArtifactKind, FeedbackTarget } from '@inkframe/shared';
import { artifactPlainText, isValidTarget } from '@inkframe/core';
import type { ModelFeedback } from './feedbackPrompt';
import { findGhostwriting } from '../../src/services/ghostwriting';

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
