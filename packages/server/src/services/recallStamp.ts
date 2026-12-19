import { createHash } from 'node:crypto';
import type { TopicTurn } from '@inkframe/shared';

/** 同一轮可能在同步后保留 ID 和话题修订号，但原话已变化。 */
export function recallStamp(turn:Pick<TopicTurn,'id'|'at'|'message'>) {
  return createHash('sha256').update(JSON.stringify([turn.id,turn.at,turn.message])).digest('hex');
}
