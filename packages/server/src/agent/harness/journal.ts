import type { RunEvent, RunScope, ModelRef, RunBudget, RunDepth } from '@inkframe/shared';
import type { Repos } from '@inkframe/db';
import { publishRunEvent } from './events';

export interface JournalEntry {
  seq: number;
  event: RunEvent;
  at: string;
}

type RunEventInput =
  | { t: 'run.start'; runId: string; scope: RunScope; model: ModelRef; budget: RunBudget; depth?: RunDepth }
  | { t: 'step.start'; step: number }
  | { t: 'assistant'; delta: string }
  | { t: 'tool.start'; callId: string; tool: string; args: unknown; target?: unknown }
  | { t: 'tool.end'; callId: string; ok: boolean; summary: string; durationMs: number; created?: unknown; evidence?: unknown; error?: unknown }
  | { t: 'scope.request'; requestId: string; reason: string; chapters: number[]; addedChars: number }
  | { t: 'budget'; used: { steps: number; chars: number; tokensIn: number; tokensOut: number } }
  | { t: 'run.end'; status: 'done' | 'failed' | 'cancelled'; stopReason?: string; usage: { tokensIn: number; tokensOut: number }; error?: { code: string; message: string } };

export class RunJournal {
  private seq = 0;
  private readonly listeners: Array<(event: RunEvent) => void> = [];

  constructor(
    private readonly repos: Repos,
    private readonly runId: string,
  ) {}

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  emit(event: RunEventInput): RunEvent {
    const fullEvent = { ...event, seq: this.nextSeq() } as RunEvent;
    this.persist(fullEvent);
    publishRunEvent(this.runId, fullEvent);
    for (const listener of this.listeners) {
      listener(fullEvent);
    }
    return fullEvent;
  }

  /** 先落库再转发（S2 §四），断线重连靠 run_event 续传。 */
  private persist(event: RunEvent): void {
    const { seq, t, ...rest } = event;
    this.repos.runEvents.insert({ runId: this.runId, seq, t, payload: JSON.stringify({ seq, t, ...rest }) });
  }

  onEvent(listener: (event: RunEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index !== -1) this.listeners.splice(index, 1);
    };
  }

  recordToolCall(input: {
    tool: string;
    args: unknown;
    result?: unknown;
    ok: boolean;
    error?: string;
    durationMs?: number;
  }): void {
    this.repos.toolCalls.insert({
      runId: this.runId,
      seq: this.nextSeq(),
      tool: input.tool,
      args: JSON.stringify(input.args),
      result: input.result !== undefined ? JSON.stringify(input.result) : undefined,
      ok: input.ok,
      error: input.error,
      durationMs: input.durationMs,
    });
  }

  recordRejected(input: { reason: string; payload: unknown }): void {
    this.repos.runRejected.insert({
      runId: this.runId,
      seq: this.nextSeq(),
      reason: input.reason,
      payload: JSON.stringify(input.payload),
    });
  }
}
