import type { ConcludeInput, ConcludeOutput } from '@inkframe/shared';
import type { ToolContext } from './context';

export function conclude(_ctx: ToolContext, _input: ConcludeInput): ConcludeOutput {
  return { ok: true };
}
