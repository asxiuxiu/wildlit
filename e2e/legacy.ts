import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { api, type Prepared } from './helpers';

/** 使用旧版 JSON 包验证兼容性，不重启旧写入接口。 */
export async function importHistory({ win, dataDir, bookId }: Prepared) {
  const path = join(dataDir, 'history.json');
  const created_at = '2026-01-01T12:00:00.000Z';
  const content = JSON.stringify({ paragraphs: ['定稿那一天窗外在下雨。'] });
  const autosave = JSON.stringify({ paragraphs: ['没有提交的草稿还在这里。'] });
  const source = { label: '旧卡片', detail: '第 2 章', summary: '门外的脚步', runId: null, nodeIds: [], evidence: [{ id: 'q', label: '摘录', quote: '台阶上的水迹。' }] };
  const report = { hard: [], subjective: [], structural: [], gaps: ['留意第二个脚印'] };
  const tables = {
    exercise: [{ id: 'ex_old', book_id: bookId, source_kind: 'node', source_id: 'deleted', title: '旧作答', spec: JSON.stringify({ goal: '雨夜' }), source_snapshot: JSON.stringify(source), status: 'active', created_at }],
    attempt: [
      { id: 'at_one', exercise_id: 'ex_old', round: 1, status: 'frozen', review: '初稿复盘', created_at, closed_at: created_at },
      { id: 'at_two', exercise_id: 'ex_old', round: 2, status: 'editing', autosave, autosaved_at: created_at, created_at },
    ],
    artifact: ['one', 'two'].map(key => ({ id: 'af_' + key, attempt_id: 'at_' + key, kind: 'prose', content, created_at, updated_at: created_at })),
    artifact_version: [1, 2].map(seq => ({ id: 'av_' + seq, artifact_id: 'af_one', seq, snapshot: content, frozen: seq - 1, label: seq === 1 ? '初稿' : '定稿', created_at })),
    feedback: [{ id: 'old-feedback', attempt_id: 'at_one', version_id: 'av_1', report: JSON.stringify(report), model_ref: '{}', status: 'ready', created_at }],
  };
  writeFileSync(path, JSON.stringify({ format: 'inkframe-export', version: 1, tables, lenses: [] }));
  expect((await api(win, 'POST', '/v1/import', { path })).status).toBe(200);
}

export async function checkHistory(win: Prepared['win']) {
  const md = (await api<{ path: string }>(win, 'POST', '/v1/export', { format: 'md' })).data;
  const text = readFileSync(md.path, 'utf8');
  for (const phrase of ['定稿那一天窗外在下雨。', '没有提交的草稿还在这里。', '台阶上的水迹。', '留意第二个脚印', '初稿复盘']) expect(text).toContain(phrase);
}
