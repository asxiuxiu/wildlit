import type { Repos } from '@inkframe/db';
import { CHAT_PERSONAS, TopicPersonasSchema, type ChatPersona, type TopicPersonas, type TopicRequest } from '@inkframe/shared';
import { badRequest, HttpError } from '../http';

const stale = () => new HttpError(409,'STALE_WRITE','角色已修改或删除，请重新选择角色后再试。');

export function readPersonas(repos: Repos): TopicPersonas {
  const raw = repos.settings.getAll().topicPersonas;
  if (raw === undefined) return { revision:0, items:[] };
  try { return TopicPersonasSchema.parse(JSON.parse(raw)); }
  catch { throw badRequest('无法读取本机自定义角色，原设置已保留。仍可使用内置角色。'); }
}

export function savePersonas(repos: Repos, input: TopicPersonas) {
  return repos.db.transaction(() => {
    if (readPersonas(repos).revision !== input.revision) throw stale();
    const next = { revision:input.revision + 1, items:input.items };
    repos.settings.putMany({ topicPersonas:JSON.stringify(next) });
    return next;
  })();
}

export function resolvePersona(repos: Repos, ref: TopicRequest['persona']): ChatPersona {
  const builtin = CHAT_PERSONAS.find(p => p.id === (ref?.id ?? 'mochi'));
  if (builtin) return builtin;
  const library = readPersonas(repos);
  const persona = library.items.find(p => p.id === ref?.id);
  if (!persona || ref?.revision !== library.revision) throw stale();
  return persona;
}
