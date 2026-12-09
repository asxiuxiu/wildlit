import type { Repos } from '@inkframe/db';
import type { RunScope } from '@inkframe/shared';

export interface ToolContext {
  repos: Repos;
  runId: string;
  bookId: string;
  scope: RunScope;
  readBlocks?: Set<number>;
  allowedBlocks: Set<number>;
  allowedChapters: Set<number>;
  onScopeExpand?: (chapters: number[]) => Promise<boolean>;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

export class ToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

export function toolError(code: string, message: string): ToolError {
  return new ToolError(code, message);
}
