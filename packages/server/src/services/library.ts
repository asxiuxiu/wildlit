import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  assertCoverage,
  blockTextOf,
  buildBlocks,
  decodeText,
  detectChapters,
  DomainError,
  type Charset,
} from '@inkframe/core';
import type { BookRow, ChapterRow } from '@inkframe/db';
import { transaction } from '@inkframe/db';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_TYPOGRAPHY,
  SettingsSchema,
  type BookSummary,
  type CommitChapter,
  type InspectResponse,
  type SearchHit,
  type Settings,
  type SettingsPatch,
  type Typography,
} from '@inkframe/shared';
import { badRequest, HttpError, notFound } from '../http';
import { diag, setDiagnosticsEnabled } from '../diagnostics';
import type { AppContext } from '../context';
import type { InspectSession } from '../inspectStore';

export function deriveTitle(filePath: string): string {
  const name = basename(filePath).replace(/\.txt$/i, '');
  const quoted = /《([^》]+)》/.exec(name);
  if (quoted?.[1]) return quoted[1].trim();
  return name.replace(/作者[:：].*$/, '').trim() || '未命名';
}

function nonSpaceLength(text: string): number {
  let count = 0;
  for (const char of text) {
    if (!/\s/.test(char)) count += 1;
  }
  return count;
}

export function inspectFile(
  ctx: AppContext,
  input: { path: string; charset?: Charset | 'auto'; mergeSoftWraps?: boolean },
): InspectResponse {
  let stat;
  try {
    stat = statSync(input.path);
  } catch {
    throw new HttpError(404, 'FILE_NOT_FOUND', '文件不存在或无法访问，请重新选择');
  }
  if (!stat.isFile()) {
    throw new HttpError(400, 'FILE_NOT_FOUND', '选择的不是一个文件');
  }

  // 导入各步耗时进诊断日志（S8 §0.2：偶发卡在「正在解析…」时能看出是哪一步）
  let mark = performance.now();
  const step = (code: string, count?: number): void => {
    const now = performance.now();
    diag(code, { ms: now - mark, ...(count === undefined ? {} : { count }) });
    mark = now;
  };
  const bytes = readFileSync(input.path);
  step('import.read', bytes.length);
  const decoded = decodeText(bytes, input.charset ?? 'auto');
  step('import.decode', decoded.text.length);
  if (decoded.text.trim() === '') {
    throw new HttpError(400, 'EMPTY_CONTENT', '文件内容为空');
  }

  const built = buildBlocks(decoded.text, { mergeSoftWraps: input.mergeSoftWraps });
  step('import.blocks', built.blocks.length);
  const detected = detectChapters(built.blocks, built.text);
  step('import.detect', detected.chapters.length);

  const token = randomUUID();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const session = ctx.inspect.create({
    token,
    path: input.path,
    title: deriveTitle(input.path),
    charset: decoded.charset,
    sha256,
    byteSize: bytes.length,
    replacementCount: decoded.replacementCount,
    text: built.text,
    blocks: built.blocks,
    chapters: detected.chapters,
  });

  return {
    token,
    meta: {
      title: session.title,
      charCount: built.text.length,
      byteSize: bytes.length,
      charset: decoded.charset,
      replacementCount: decoded.replacementCount,
    },
    chapters: detected.chapters,
    blocks: built.blocks.map((block) => ({ id: block.id, kind: block.kind })),
    warnings: detected.warnings,
  };
}

function requireSession(ctx: AppContext, token: string): InspectSession {
  const session = ctx.inspect.get(token);
  if (!session) {
    throw new HttpError(410, 'INVALID_TOKEN', '解析结果已过期，请重新选择文件');
  }
  return session;
}

export function inspectBlocks(
  ctx: AppContext,
  token: string,
  from: number,
  to: number,
  limit = 200,
) {
  const session = requireSession(ctx, token);
  const blocks = session.blocks.filter((block) => block.id >= from && block.id <= to);
  return blocks.slice(0, limit).map((block) => ({
    id: block.id,
    text: blockTextOf(session.text, block),
    kind: block.kind,
  }));
}

function validateSubmittedChapters(chapters: CommitChapter[]): CommitChapter[] {
  return chapters.map((chapter, index) => {
    const title = chapter.title.trim();
    if (title === '') {
      throw new HttpError(400, 'INVALID_CHAPTERS', `第 ${index + 1} 章标题为空`);
    }
    return { ...chapter, title, ordinal: index + 1 };
  });
}

export function commitInspection(
  ctx: AppContext,
  token: string,
  submitted: CommitChapter[],
): { bookId: string; chapterCount: number; elapsedMs: number } {
  const session = requireSession(ctx, token);
  const chapters = validateSubmittedChapters(submitted);
  assertCoverage(chapters, session.blocks.map((block) => block.id));

  const bookId = randomUUID();
  const importedAt = new Date().toISOString();
  const started = performance.now();

  try {
    transaction(ctx.repos.db, () => {
      ctx.repos.books.insert({
        id: bookId,
        title: session.title,
        sourcePath: session.path,
        sourceSha256: session.sha256,
        charset: session.charset as Charset,
        charCount: session.text.length,
        importedAt,
      });
      ctx.repos.contents.insert(bookId, session.text);
      const baseId = ctx.repos.blocks.insertMany(bookId, session.blocks, session.text);
      ctx.repos.chapters.insertMany(
        chapters.map((chapter) => {
          const draft = session.chapters.find((item) => item.ordinal === chapter.ordinal);
          const untouched =
            draft !== undefined &&
            draft.title === chapter.title &&
            draft.startBlock === chapter.startBlock &&
            draft.endBlock === chapter.endBlock;
          return {
            id: `${bookId}:${chapter.ordinal}`,
            bookId,
            ordinal: chapter.ordinal,
            title: chapter.title,
            startBlock: baseId + chapter.startBlock - 1,
            endBlock: baseId + chapter.endBlock - 1,
            source: untouched ? ('detected' as const) : ('user' as const),
            confidence: untouched ? draft.confidence : 1,
            volume: draft?.volume ?? '',
          };
        }),
      );
    });
  } catch (error) {
    diag(`import.commit:${error instanceof DomainError ? error.code : 'DB_ERROR'}`, { ms: performance.now() - started });
    if (error instanceof DomainError) throw error;
    throw new HttpError(500, 'DB_ERROR', '导入写入失败，已回滚', String(error));
  }
  diag('import.commit', { ms: performance.now() - started, count: session.blocks.length });

  ctx.inspect.delete(token);
  return {
    bookId,
    chapterCount: chapters.length,
    elapsedMs: Math.round(performance.now() - started),
  };
}

export function listBooks(ctx: AppContext): BookSummary[] {
  return ctx.repos.books.list().map((book) => {
    const position = ctx.repos.positions.get(book.id);
    return {
      id: book.id,
      title: book.title,
      charCount: book.charCount,
      chapterCount: book.chapterCount,
      charset: book.charset as BookSummary['charset'],
      importedAt: book.importedAt,
      sourceMissing: book.sourcePath ? !existsSync(book.sourcePath) : false,
      readPosition: position
        ? {
            chapterOrdinal: position.chapterOrdinal,
            blockId: position.blockId,
            offsetInBlock: position.offsetInBlock,
            updatedAt: position.updatedAt,
          }
        : null,
    };
  });
}

export function requireBook(ctx: AppContext, bookId: string): BookRow {
  const book = ctx.repos.books.get(bookId);
  if (!book) throw notFound('找不到这本书');
  return book;
}

export function chapterCharCounts(
  chapters: ChapterRow[],
  blocks: Array<{ id: number; offset: number; length: number; kind: string }>,
  text: string,
): Map<number, number> {
  const counts = new Map<number, number>();
  let cursor = 0;
  for (const block of blocks) {
    if (cursor >= chapters.length) break;
    while (cursor < chapters.length && chapters[cursor]!.endBlock < block.id) cursor += 1;
    if (cursor >= chapters.length) break;
    const chapter = chapters[cursor]!;
    if (block.id < chapter.startBlock) continue;
    if (block.kind !== 'paragraph') continue;
    counts.set(chapter.ordinal, (counts.get(chapter.ordinal) ?? 0) + nonSpaceLength(blockTextOf(text, block)));
  }
  return counts;
}

export function listChapters(ctx: AppContext, bookId: string) {
  requireBook(ctx, bookId);
  const text = ctx.repos.contents.getText(bookId);
  if (text === undefined) throw new HttpError(500, 'DB_ERROR', '正文缺失');
  const chapters = ctx.repos.chapters.list(bookId);
  let counts = ctx.chapterChars.get(bookId);
  if (!counts) {
    const blocks = ctx.repos.blocks.offsets(bookId);
    counts = chapterCharCounts(chapters, blocks, text);
    ctx.chapterChars.set(bookId, counts);
  }
  return chapters.map((chapter) => ({
    ordinal: chapter.ordinal,
    title: chapter.title,
    chars: counts.get(chapter.ordinal) ?? 0,
    startBlock: chapter.startBlock,
    endBlock: chapter.endBlock,
    confidence: chapter.confidence,
    source: chapter.source,
    ...(chapter.volume ? { volume: chapter.volume } : {}),
  }));
}

export function readBlocks(
  ctx: AppContext,
  bookId: string,
  from: number,
  to: number,
  limit = 500,
) {
  requireBook(ctx, bookId);
  const text = ctx.repos.contents.getText(bookId);
  if (text === undefined) throw new HttpError(500, 'DB_ERROR', '正文缺失');
  const rows = ctx.repos.blocks.range(bookId, from, to, limit);
  return rows.map((block) => ({
    id: block.id,
    text: blockTextOf(text, block),
    kind: block.kind,
  }));
}

export function saveReadPosition(
  ctx: AppContext,
  bookId: string,
  position: { chapterOrdinal: number; blockId: number; offsetInBlock: number },
): { ok: true } {
  requireBook(ctx, bookId);
  const chapters = ctx.repos.chapters.list(bookId);
  const chapter = chapters.find((row) => row.ordinal === position.chapterOrdinal);
  if (!chapter) throw badRequest('章节不存在');
  if (position.blockId < chapter.startBlock || position.blockId > chapter.endBlock) {
    throw badRequest('阅读位置不在该章范围内');
  }
  ctx.repos.positions.put(bookId, position, new Date().toISOString());
  return { ok: true };
}

export function resliceBook(
  ctx: AppContext,
  bookId: string,
  submitted: CommitChapter[],
  reason: 'split' | 'merge' | 'rename' | 'manual',
): { ok: true; chapterCount: number } {
  requireBook(ctx, bookId);
  const chapters = validateSubmittedChapters(submitted);
  const blockIds = ctx.repos.blocks.ids(bookId);
  assertCoverage(chapters, blockIds);

  const now = new Date().toISOString();
  const previous = ctx.repos.chapters.list(bookId);
  transaction(ctx.repos.db, () => {
    ctx.repos.chapters.replaceAll(
      bookId,
      chapters.map((chapter) => ({
        id: `${bookId}:${chapter.ordinal}`,
        bookId,
        ordinal: chapter.ordinal,
        title: chapter.title,
        startBlock: chapter.startBlock,
        endBlock: chapter.endBlock,
        source: 'user' as const,
        confidence: 1,
        volume:
          previous.find(
            (row) => row.startBlock <= chapter.startBlock && row.endBlock >= chapter.startBlock,
          )?.volume ?? '',
      })),
    );
    ctx.repos.chapters.saveRevision(
      bookId,
      chapters.map((chapter) => ({
        ordinal: chapter.ordinal,
        title: chapter.title,
        startBlock: chapter.startBlock,
        endBlock: chapter.endBlock,
      })),
      reason,
      now,
    );
  });

  ctx.chapterChars.delete(bookId);
  return { ok: true, chapterCount: chapters.length };
}

export function removeBook(ctx: AppContext, bookId: string): { ok: true } {
  requireBook(ctx, bookId);
  transaction(ctx.repos.db, () => {
    const range = ctx.repos.db
      .prepare('SELECT MIN(id) AS firstId, MAX(id) AS lastId FROM block WHERE book_id = ?')
      .get(bookId) as { firstId: number | null; lastId: number | null };
    if (range.firstId !== null && range.lastId !== null) {
      ctx.repos.blocks.deleteFts({ firstId: range.firstId, lastId: range.lastId });
    }
    ctx.repos.books.remove(bookId);
  });
  ctx.chapterChars.delete(bookId);
  ctx.repos.search.invalidate(bookId);
  return { ok: true };
}

export function searchBook(
  ctx: AppContext,
  bookId: string,
  query: string,
  limit: number,
): SearchHit[] {
  requireBook(ctx, bookId);
  const capped = Math.max(1, Math.min(50, limit));
  return ctx.repos.search.search(bookId, query, capped);
}

const SETTINGS_KEY = 'ui';

export function getSettings(ctx: AppContext): Settings {
  const raw = ctx.repos.settings.getAll()[SETTINGS_KEY];
  let parsed: Partial<Settings> = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw) as Partial<Settings>;
    } catch {
      parsed = {};
    }
  }
  return SettingsSchema.parse({
    typography: { ...DEFAULT_TYPOGRAPHY, paper: 'auto', ...(parsed.typography ?? {}) },
    theme: parsed.theme ?? 'dark',
    appearance: { ...DEFAULT_APPEARANCE, ...(parsed.appearance ?? {}) },
    diagnostics: parsed.diagnostics ?? true,
  });
}

export function updateSettings(ctx: AppContext, patch: SettingsPatch): Settings {
  const current = getSettings(ctx);
  const typography: Typography = {
    ...current.typography,
    ...(patch.typography ?? {}),
  };
  const next = SettingsSchema.parse({
    typography,
    theme: patch.theme ?? current.theme,
    appearance: { ...DEFAULT_APPEARANCE, ...current.appearance, ...(patch.appearance ?? {}) },
    diagnostics: patch.diagnostics ?? current.diagnostics ?? true,
  });
  ctx.repos.settings.putMany({ [SETTINGS_KEY]: JSON.stringify(next) });
  setDiagnosticsEnabled(next.diagnostics !== false);
  return next;
}

export function getReadPosition(ctx: AppContext, bookId: string) {
  requireBook(ctx, bookId);
  return ctx.repos.positions.get(bookId) ?? null;
}
