import type { Repos } from '@inkframe/db';
import type { ReviewStatsResponse, ReviewStatsRow, RunDepth } from '@inkframe/shared';

/**
 * 按角度汇总 AI 节点的审阅状态（S4 §4.4）。读取时由 node、run、node_revision 聚合，
 * 不建统计表、不写库（G6）；只给数量，不打分、不排名。
 */
export function reviewStats(repos: Repos, lensId: string, filter: { depth?: RunDepth; modelId?: string }): ReviewStatsResponse {
  const where = ["r.lens_id = ?", "n.origin = 'ai'"];
  const params: unknown[] = [lensId];
  if (filter.depth) { where.push('r.depth = ?'); params.push(filter.depth); }
  if (filter.modelId) { where.push("json_extract(r.model_ref, '$.modelId') = ?"); params.push(filter.modelId); }
  const rows = repos.db.prepare(
    `SELECT n.type AS nodeType, r.depth AS depth, COALESCE(json_extract(r.model_ref, '$.modelId'), '') AS modelId, n.review AS review,
            COUNT(*) AS total,
            SUM(CASE WHEN EXISTS (
              SELECT 1 FROM node_revision v WHERE v.node_id = n.id AND v.op IN ('edit', 'revert')
                AND (json_extract(v.patch, '$.title') IS NOT NULL OR json_extract(v.patch, '$.summaryMd') IS NOT NULL)
            ) THEN 1 ELSE 0 END) AS edited
     FROM node n JOIN run r ON r.id = n.run_id
     WHERE ${where.join(' AND ')}
     GROUP BY n.type, r.depth, modelId, n.review`,
  ).all(...params) as Array<{ nodeType: string; depth: RunDepth; modelId: string; review: keyof ReviewStatsRow['counts']; total: number; edited: number }>;

  const grouped = new Map<string, ReviewStatsRow>();
  for (const row of rows) {
    const key = `${row.nodeType}\u0000${row.depth}\u0000${row.modelId}`;
    const entry = grouped.get(key) ?? { nodeType: row.nodeType, depth: row.depth, modelId: row.modelId, counts: { draft: 0, discussing: 0, needs_reread: 0, disputed: 0, confirmed: 0 }, edited: 0 };
    if (row.review in entry.counts) entry.counts[row.review] += row.total;
    entry.edited += row.edited;
    grouped.set(key, entry);
  }
  return { rows: [...grouped.values()] };
}
