import type { Repos } from '@inkframe/db';
import type { RunScope } from '@inkframe/shared';

export interface ScopeState {
  scope: RunScope;
  allowedChapters: Set<number>;
  allowedBlocks: Set<number>;
}

export function createScope(repos: Repos, scope: RunScope): ScopeState {
  const allowedChapters = new Set<number>();
  for (let i = scope.chapterFrom; i <= scope.chapterTo; i += 1) {
    allowedChapters.add(i);
  }

  const chapters = repos.chapters.list(scope.bookId);
  const allowedBlocks = new Set<number>();

  for (const chapter of chapters) {
    if (chapter.ordinal < scope.chapterFrom || chapter.ordinal > scope.chapterTo) continue;
    for (let blockId = chapter.startBlock; blockId <= chapter.endBlock; blockId += 1) {
      allowedBlocks.add(blockId);
    }
  }

  return {
    scope,
    allowedChapters,
    allowedBlocks,
  };
}

export function expandScope(state: ScopeState, repos: Repos, chapters: number[]): void {
  const allChapters = repos.chapters.list(state.scope.bookId);

  for (const ordinal of chapters) {
    state.allowedChapters.add(ordinal);
    const chapter = allChapters.find((c) => c.ordinal === ordinal);
    if (!chapter) continue;
    for (let blockId = chapter.startBlock; blockId <= chapter.endBlock; blockId += 1) {
      state.allowedBlocks.add(blockId);
    }
  }
}

export function isBlockAllowed(state: ScopeState, blockId: number): boolean {
  return state.allowedBlocks.has(blockId);
}

export function isChapterAllowed(state: ScopeState, ordinal: number): boolean {
  return state.allowedChapters.has(ordinal);
}
