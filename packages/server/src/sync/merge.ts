import { scrubTopic } from '@inkframe/core';
import { TopicSchema } from '@inkframe/shared';
import { createHash } from 'node:crypto';

/**
 * 三方合并（SYNC.md 第七节），粒度是行；纯函数，不碰数据库与网络。
 * 基线只存每行的哈希。哈希前缀 `!` 表示「这一行只在云端保留」：本机写不进去（唯一约束冲突、定稿不可改），
 * 本机没有它不算删除。
 */

export type Row = Record<string, unknown>;
/** 表 → 行键 → 行（云端写法） */
export type TableRows = Record<string, Record<string, Row>>;
/** 表 → 行键 → 行哈希 */
export type BaseHashes = Record<string, Record<string, string>>;

export interface ForeignKey {
  table: string;
  column: string;
  parent: string;
  /** 父行没了时子行的处理：删除（默认），或把这一列置空 */
  onMissing?: 'delete' | 'null';
}

export interface MergeInput {
  base: BaseHashes;
  local: TableRows;
  remote: TableRows;
  /** 云端文件的 rev 比基线还旧：把云端当作基线，不让旧数据覆盖新数据 */
  remoteStale?: boolean;
  foreignKeys?: readonly ForeignKey[];
  /** 行的时间：两边都改了且不同时较新的胜出；没有时间时用本机 */
  timeOf?: (table: string, row: Row) => string | null;
}

export interface MergeResult {
  merged: TableRows;
  /** 两边都改了、内容不同的行 */
  conflicts: number;
  /** 合并结果与本机不同的行数（要写回本机） */
  pulled: number;
  /** 合并结果与云端不同的行数（要推送） */
  pushed: number;
  /** 会删掉本机的行，或用云端覆盖本机改过的行：写回前先备份 */
  risky: boolean;
}

export function rowHash(row: Row): string {
  const keys = Object.keys(row).sort();
  return createHash('sha256').update(JSON.stringify(keys.map((key) => [key, row[key] ?? null]))).digest('hex').slice(0, 16);
}

const TIME_FIELDS = ['updated_at', 'autosaved_at', 'reviewed_at', 'ready_at', 'submitted_at', 'closed_at', 'deleted_at', 'removed_at', 'ended_at', 'at', 'created_at'] as const;

export function defaultTimeOf(_table: string, row: Row): string | null {
  let best: string | null = null;
  for (const field of TIME_FIELDS) {
    const value = row[field];
    if (typeof value === 'string' && value && (best === null || value > best)) best = value;
  }
  return best;
}

type Decision = { row: Row | undefined; conflict: boolean };

function decide(baseRaw: string | undefined, local: Row | undefined, remote: Row | undefined, input: MergeInput, table: string): Decision {
  const held = baseRaw?.startsWith('!') ?? false;
  const base = held ? baseRaw!.slice(1) : baseRaw;
  if (input.remoteStale) return { row: local ?? (held ? remote : undefined), conflict: false };
  const localHash = local ? rowHash(local) : held ? base : undefined;
  const remoteHash = remote ? rowHash(remote) : undefined;
  const effectiveLocal = local ?? (held ? remote : undefined);
  const localChanged = localHash !== base;
  const remoteChanged = remoteHash !== base;
  if (!localChanged && !remoteChanged) return { row: effectiveLocal ?? remote, conflict: false };
  if (localChanged && !remoteChanged) return { row: local, conflict: false };
  if (!localChanged && remoteChanged) return { row: remote, conflict: false };
  // 两边都变了
  if (localHash === remoteHash) return { row: local ?? remote, conflict: false };
  if (!local) return { row: remote, conflict: false }; // 本机删了、云端改了：编辑优先
  if (!remote) return { row: local, conflict: false }; // 本机改了、云端删了：保留本机
  const timeOf = input.timeOf ?? defaultTimeOf;
  const localTime = timeOf(table, local);
  const remoteTime = timeOf(table, remote);
  return { row: remoteTime !== null && (localTime === null ? false : remoteTime > localTime) ? remote : local, conflict: true };
}

export function mergeRows(input: MergeInput): MergeResult {
  const tables = new Set([...Object.keys(input.local), ...Object.keys(input.remote), ...Object.keys(input.base)]);
  const merged: TableRows = {};
  let conflicts = 0;
  for (const table of tables) {
    const local = input.local[table] ?? {};
    const remote = input.remote[table] ?? {};
    const base = input.base[table] ?? {};
    const out: Record<string, Row> = {};
    for (const key of new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base)])) {
      const decision = decide(base[key], local[key], remote[key], input, table);
      if (decision.conflict) conflicts += 1;
      if (decision.row) out[key] = decision.row;
    }
    merged[table] = out;
  }
  // 墓碑取并集。旧设备上的修改不能复活已清理的内容或引用。
  if (tables.has('topic_erasure')) {
    const erased = merged.topic_erasure ??= {};
    for (const scope of [input.local, input.remote]) for (const [id, marker] of Object.entries(scope.topic_erasure ?? {})) {
      if (!erased[id] || marker.purge === 1) erased[id] = marker;
      if (merged.topic) delete merged.topic[id];
    }
    for (const [key, row] of Object.entries(merged.topic ?? {})) {
      const topic = TopicSchema.parse(JSON.parse(String(row.content)));
      let changed = false;
      for (const [id, marker] of Object.entries(erased)) if (marker.purge === 1 && scrubTopic(topic, id)) changed = true;
      if (changed) {
        topic.revision += 1;
        merged.topic![key] = { ...row, revision: topic.revision, content: JSON.stringify(topic) };
      }
    }
  }
  repairForeignKeys(merged, input.local, input.remote, input.foreignKeys ?? []);

  let pulled = 0;
  let pushed = 0;
  let risky = false;
  for (const table of tables) {
    const out = merged[table] ?? {};
    const local = input.local[table] ?? {};
    const remote = input.remote[table] ?? {};
    const base = input.base[table] ?? {};
    for (const key of new Set([...Object.keys(out), ...Object.keys(local), ...Object.keys(remote)])) {
      const result = out[key];
      const resultHash = result ? rowHash(result) : undefined;
      const localRow = local[key];
      const localHash = localRow ? rowHash(localRow) : undefined;
      const held = base[key]?.startsWith('!') && !localRow;
      if (resultHash !== localHash && !held) {
        pulled += 1;
        const baseHash = base[key]?.replace(/^!/, '');
        if (localRow && (!result || localHash !== baseHash)) risky = true;
      }
      if (resultHash !== (remote[key] ? rowHash(remote[key]) : undefined)) pushed += 1;
    }
  }
  return { merged, conflicts, pulled, pushed, risky };
}

/** 子行引用的父行被另一边删掉：把父行恢复回来；两边都没有父行，子行跟着删除（或置空） */
function repairForeignKeys(merged: TableRows, local: TableRows, remote: TableRows, foreignKeys: readonly ForeignKey[]): void {
  for (let pass = 0; pass < 20; pass += 1) {
    let changed = false;
    for (const fk of foreignKeys) {
      const children = merged[fk.table];
      if (!children) continue;
      for (const [key, row] of Object.entries(children)) {
        const ref = row[fk.column];
        if (ref === null || ref === undefined) continue;
        const parentKey = String(ref);
        const parents = (merged[fk.parent] ??= {});
        if (parents[parentKey]) continue;
        const restored = remote[fk.parent]?.[parentKey] ?? local[fk.parent]?.[parentKey];
        if (restored) {
          parents[parentKey] = restored;
        } else if (fk.onMissing === 'null') {
          children[key] = { ...row, [fk.column]: null };
        } else {
          delete children[key];
        }
        changed = true;
      }
    }
    if (!changed) return;
  }
}
