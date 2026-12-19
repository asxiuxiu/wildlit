import { randomUUID } from 'node:crypto';
import type { Repos } from '@inkframe/db';
import { TurnSchema, type CreateWorld, type Topic } from '@inkframe/shared';
import { addIdea } from './topicBoard';
import { staleReflection } from './reflections';

/** 新世界与原来的构思共用一个对象。空世界不制造占位对话。 */
export function createWorld(repos: Repos, { title, premise }: CreateWorld) {
  const at = new Date().toISOString();
  const topic: Topic = { id: randomUUID(), purpose: 'plan', revision: 0, updatedAt: at, title,
    ideas: [], ties: [], turns: [], archived: false, paused: false, versions: [], question: '', branches: [] };
  if (premise) {
    const turn = TurnSchema.parse({
      id: randomUUID(), at, message: premise, studioNote: true,
      mode: 'follow', branch: '', organize: false, only: true, exclude: [], sources: [],
      excluded: false, correction: false, done: true, chat: false,
    });
    topic.turns.push(turn);
    addIdea(topic, turn, { kind: 'intent', body: premise, origin: 'author', state: 'kept', touched: true });
  }
  const saved = repos.topics.save(topic);
  if (!saved) throw staleReflection();
  return saved;
}
