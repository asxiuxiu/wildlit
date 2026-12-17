import type { Repos } from '@inkframe/db';

/** 直接模拟旧版落库结果，不依赖已移除的用户入口，也不会发起模型请求。 */
export function seedHistory(repos: Repos, bookId: string | null, sourceId: string) {
  const repo = repos.practice;
  const exercise = repo.insertExercise({
    bookId, sourceKind: 'node', sourceId, title: '旧写作记录',
    spec: JSON.stringify({ goal: '让读者等一个答案', artifactKind: 'prose' }),
    sourceSnapshot: JSON.stringify({ label: '原始卡片', detail: '第 2 章', summary: '计数形成期待', runId: null, nodeIds: [sourceId], evidence: [{ id: 'old', label: '第二段', quote: '有人还在数数。' }] }),
  });
  const first = repo.insertAttempt(exercise.id);
  const content = JSON.stringify({ paragraphs: ['他醒来时嘴里全是铁锈味。'] });
  const artifact = repo.insertArtifact(first.id, 'prose', content);
  repo.markSubmitted(first.id);
  const version = repo.insertVersion(artifact.id, content, false, '第一次提交');
  repo.insertFeedback({
    attemptId: first.id, versionId: version.id, status: 'ready', modelRef: '{}',
    report: JSON.stringify({ hard: [], structural: [{ id: 'one', target: { kind: 'paragraph', index: 0 }, observation: '开头保留了悬念', confidence: 'high' }], subjective: [], gaps: [] }),
  });
  repo.writeReview(first.id, '留一点空白');
  const frozen = repo.insertVersion(artifact.id, content, true, '定稿');
  repo.markFrozen(first.id);
  repo.closeAttempts(exercise.id);
  const next = repo.insertAttempt(exercise.id, frozen.id);
  repo.insertArtifact(next.id, 'prose', content);
  repo.autosave(next.id, JSON.stringify({ paragraphs: ['没写完的第二稿'] }));
  return exercise.id;
}
