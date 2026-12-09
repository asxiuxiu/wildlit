import type { Repos } from '@inkframe/db';
import type { ModelRef, RunBudget, RunScope, RunEvent } from '@inkframe/shared';
import type { LensSpec } from '@inkframe/core';
import { createBudget, checkBudget, addStep, type BudgetState } from './budget';
import { createScope, expandScope, type ScopeState } from './scope';
import { RunJournal } from './journal';
import { buildFullPrompt } from './prompt';

export interface HarnessOptions {
  repos: Repos;
  runId: string;
  bookId: string;
  bookTitle: string;
  lens: LensSpec;
  scope: RunScope;
  model: ModelRef;
  budget: RunBudget;
  onEvent?: (event: RunEvent) => void;
  onScopeExpandRequest?: (chapters: number[], reason: string) => Promise<boolean>;
}

export interface HarnessState {
  status: 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'awaiting_scope';
  budget: BudgetState;
  scope: ScopeState;
  journal: RunJournal;
  abortController: AbortController;
}

export async function runHarness(options: HarnessOptions): Promise<void> {
  const { repos, runId, bookId, bookTitle, lens, scope, model, budget, onEvent, onScopeExpandRequest } = options;

  const budgetState = createBudget(budget);
  const scopeState = createScope(repos, scope);
  const journal = new RunJournal(repos, runId);
  const abortController = new AbortController();

  if (onEvent) {
    journal.onEvent(onEvent);
  }

  const state: HarnessState = {
    status: 'running',
    budget: budgetState,
    scope: scopeState,
    journal,
    abortController,
  };

  journal.emit({
    t: 'run.start',
    runId,
    scope,
    model,
    budget,
  });

  repos.runs.update(runId, { status: 'running' });

  try {
    const _prompt = buildFullPrompt({
      lens,
      bookTitle,
      chapterFrom: scope.chapterFrom,
      chapterTo: scope.chapterTo,
      totalChars: 0,
    });

    let step = 0;
    const concluded = false;

    while (!concluded && state.status === 'running') {
      const budgetCheck = checkBudget(budgetState);
      if (budgetCheck.exceeded) {
        journal.emit({
          t: 'run.end',
          status: 'done',
          stopReason: `budget:${budgetCheck.reason}`,
          usage: {
            tokensIn: budgetState.used.tokensIn,
            tokensOut: budgetState.used.tokensOut,
          },
        });
        repos.runs.update(runId, {
          status: 'done',
          stopReason: `budget:${budgetCheck.reason}`,
          endedAt: new Date().toISOString(),
        });
        return;
      }

      step += 1;
      addStep(budgetState);
      journal.emit({ t: 'step.start', step });

      const _toolContext = {
        repos,
        runId,
        bookId,
        scope,
        allowedBlocks: scopeState.allowedBlocks,
        allowedChapters: scopeState.allowedChapters,
        onScopeExpand: onScopeExpandRequest
          ? async (chapters: number[]) => {
              state.status = 'awaiting_scope';
              repos.runs.update(runId, { status: 'awaiting_scope' });
              const approved = await onScopeExpandRequest(chapters, '需要读取更多原文');
              if (approved) {
                expandScope(scopeState, repos, chapters);
                state.status = 'running';
                repos.runs.update(runId, { status: 'running' });
              } else {
                state.status = 'running';
                repos.runs.update(runId, { status: 'running' });
              }
              return approved;
            }
          : undefined,
      };

      break;
    }

    journal.emit({
      t: 'run.end',
      status: 'done',
      usage: {
        tokensIn: budgetState.used.tokensIn,
        tokensOut: budgetState.used.tokensOut,
      },
    });
    repos.runs.update(runId, {
      status: 'done',
      endedAt: new Date().toISOString(),
      tokenIn: budgetState.used.tokensIn,
      tokenOut: budgetState.used.tokensOut,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    journal.emit({
      t: 'run.end',
      status: 'failed',
      usage: {
        tokensIn: budgetState.used.tokensIn,
        tokensOut: budgetState.used.tokensOut,
      },
      error: {
        code: 'HARNESS_ERROR',
        message: errorMessage,
      },
    });
    repos.runs.update(runId, {
      status: 'failed',
      endedAt: new Date().toISOString(),
      error: errorMessage,
    });
    throw error;
  }
}

export function pauseRun(repos: Repos, runId: string): void {
  repos.runs.update(runId, { paused: true });
}

export function resumeRun(repos: Repos, runId: string): void {
  repos.runs.update(runId, { paused: false });
}

export function cancelRun(repos: Repos, runId: string): void {
  repos.nodes.markIncomplete(runId);
  repos.runs.update(runId, {
    status: 'cancelled',
    endedAt: new Date().toISOString(),
  });
}
