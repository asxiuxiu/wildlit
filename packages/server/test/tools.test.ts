import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { createScope } from '../src/agent/harness/scope';
import { readBlocks } from '../src/agent/tools/readBlocks';
import { listChapters } from '../src/agent/tools/listChapters';
import { createNode } from '../src/agent/tools/createNode';
import { parseToolInput } from '../src/agent/tools/definitions';
import { buildLensPrompt } from '../src/agent/harness/prompt';
import { LensSpecSchema } from '@inkframe/core';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import type { ToolContext } from '../src/agent/tools/context';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function setup(chapterTo = 2): ToolContext {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-tools-'));
  const boot = bootstrap(dir);
  cleanups.push(() => { boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  const repos = boot.ctx.repos;
  const lens = LensSpecSchema.parse(golden3);
  repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  const scope = { bookId, chapterFrom: 1, chapterTo };
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify(scope), modelRef: '{}' });
  const state = createScope(repos, scope);
  return { repos, runId: run.id, bookId, scope, allowedBlocks: state.allowedBlocks, allowedChapters: state.allowedChapters, readBlocks: new Set() };
}

const read = (ctx: ToolContext, raw: unknown) => {
  const parsed = parseToolInput('read_blocks', undefined, raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return readBlocks(ctx, parsed.input as never);
};

describe('read_blocks 容错（真实模型走查暴露的问题）', () => {
  it('list_chapters 给出每章段数', () => {
    const ctx = setup();
    const chapters = listChapters(ctx, {}).chapters;
    expect(chapters[0]!.paragraphs).toBeGreaterThan(0);
  });

  it('from 缺省或为 0 时从第 1 段读；混带 blockFrom 时按章读；返回续读起点', () => {
    const ctx = setup();
    const total = listChapters(ctx, {}).chapters[0]!.paragraphs;
    const a = read(ctx, { chapter: 1, from: 0, to: 5 });
    expect(a.blocks).toHaveLength(5);
    expect(a).toMatchObject({ chapter: 1, from: 1, to: 5, paragraphs: total, nextFrom: 6 });
    const b = read(ctx, { chapter: 1, blockFrom: 1, blockTo: 10 });
    expect(b.blocks[0]!.id).toBe(ctx.repos.chapters.list(ctx.bookId)[0]!.startBlock);
    const c = read(ctx, { chapter: 1 });
    expect(c.blocks).toHaveLength(Math.min(100, total));
  });

  it('from 超出本章时提示段号范围，不是段落 id', () => {
    const ctx = setup();
    expect(() => read(ctx, { chapter: 1, from: 120340, to: 120420 })).toThrow(/章内段号/);
  });

  it('按段落 id 读取跨出范围时只返回范围内部分；整章越界仍拒绝', () => {
    const ctx = setup(1);
    const chapter = ctx.repos.chapters.list(ctx.bookId)[0]!;
    const result = read(ctx, { blockFrom: chapter.endBlock - 2, blockTo: chapter.endBlock + 20 });
    expect(result.blocks.map((block) => block.id)).toEqual([chapter.endBlock - 2, chapter.endBlock - 1, chapter.endBlock]);
    expect(result.truncated).toBe(true);
    expect(() => read(ctx, { chapter: 2, from: 1, to: 5 })).toThrow(/不在允许范围内/);
    expect(() => read(ctx, { blockFrom: chapter.endBlock + 1, blockTo: chapter.endBlock + 5 })).toThrow(/不在允许范围内/);
    expect(() => read(ctx, { blockFrom: 999999, blockTo: 1000005 })).toThrow(/不属于本书/);
  });
});

describe('attrs 说明', () => {
  it('提示词列出每种类型的 attrs 字段与枚举值', () => {
    const prompt = buildLensPrompt(LensSpecSchema.parse(golden3));
    expect(prompt).toContain('first_conflict（首个冲突）attrs: { opponent: string, trigger: string, escalation: string }');
    expect(prompt).toContain('"weak"|"medium"|"strong"');
  });

  it('invalid_attrs 的提示写明正确字段与模型给出的字段', () => {
    const ctx = setup();
    const result = createNode(ctx, { type: 'first_conflict', title: '冲突', summary: '这是一个足够长的摘要文本', evidence: [{ quote: '像有人在数着什么。　　第1章 的第3段。' }], attrs: { trigger: 'x', escalations: ['y'] } } as never);
    expect(result.ok).toBe(false);
    const hint = (result as { hint: string }).hint;
    expect(hint).toContain('{ opponent: string, trigger: string, escalation: string }');
    expect(hint).toContain('escalations');
  });
});

describe('参数错误说明', () => {
  it('证据太短时说明实际字数与改法；缺字段时直接点名', () => {
    const short = parseToolInput('create_node', undefined, { type: 'expectation', title: '期待', summary: '足够长的摘要文本内容', evidence: [{ quote: '太短的引文' }], attrs: {} });
    expect(short.ok).toBe(false);
    expect(!short.ok && short.error.message).toContain('evidence.0.quote 只有 5 字');
    const missing = parseToolInput('create_edge', '{}', {});
    expect(!missing.ok && missing.error.message).toContain('缺少必填字段 from');
  });
});
