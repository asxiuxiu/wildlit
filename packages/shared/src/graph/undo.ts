import { UndoTokenSchema, type UndoToken } from '../schemas/graph';

/** 跳转栈最多 20 层（S3 §三.4），超出时丢弃最早的一层。 */
export const JUMP_STACK_LIMIT = 20;

export function pushToken(stack: readonly UndoToken[], token: UndoToken): UndoToken[] {
  const next = [...stack, token];
  return next.length > JUMP_STACK_LIMIT ? next.slice(next.length - JUMP_STACK_LIMIT) : next;
}

export function serializeToken(token: UndoToken): string {
  return JSON.stringify(UndoTokenSchema.parse(token));
}

export function parseToken(raw: string): UndoToken | null {
  try {
    const parsed = UndoTokenSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
