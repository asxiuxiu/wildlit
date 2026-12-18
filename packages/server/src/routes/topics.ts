import { z } from 'zod';
import { scrubTopic, topicContext } from '@inkframe/core';
import { TopicEditSchema, TopicMemorySchema, TopicPersonasSchema, TopicRequestSchema, TopicSourceSchema, TopicStartSchema } from '@inkframe/shared';
import { readPersonas, savePersonas } from '../services/topicPersonas';
import type { AppContext } from '../context';
import type { Router } from '../router';
import { changeTopic, currentTopic, runTopic, sourceNow, startTurn } from '../services/topics';
import { staleReflection } from '../services/reflections';

export function registerTopicRoutes(router: Router, { repos }: AppContext) {
  router.get('/v1/topic-personas', () => readPersonas(repos));
  router.put('/v1/topic-personas', req => savePersonas(repos,TopicPersonasSchema.parse(req.body)));
  router.get('/v1/topics', () => repos.topics.list());
  router.get('/v1/topics/:id', req => currentTopic(repos,req.params.id!));
  router.post('/v1/topics', req => startTurn(repos,TopicStartSchema.parse(req.body)));
  router.post('/v1/topics/preview', req => {
    const input = TopicStartSchema.parse(req.body);
    const topic = startTurn(repos,input,true);
    return topicContext(topic,topic.turns.find(t => t.id === input.turnId)!);
  });
  router.post('/v1/topics/resolve', req => z.array(TopicSourceSchema).max(300).parse(req.body).map(link => sourceNow(repos,link) ?? null));
  router.put('/v1/topics/:id', req => {
    const { revision, action } = TopicEditSchema.parse(req.body);
    return changeTopic(repos,req.params.id!,revision,action);
  });
  router.post('/v1/topics/:id/model', async req => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    req.res.once('close',cancel);
    try { return await runTopic(repos,req.params.id!,TopicRequestSchema.parse(req.body),controller.signal); }
    finally { req.res.off('close',cancel); }
  });
  router.delete('/v1/topics/:id', req => {
    const id = req.params.id!;
    const revision = z.coerce.number().int().positive().parse(req.url.searchParams.get('revision'));
    const purge = z.enum(['yes','no']).parse(req.url.searchParams.get('purge')) === 'yes';
    repos.db.transaction(() => {
      const item = repos.topics.get(id);
      if (!item || !repos.topics.erase(id,revision,purge,t => scrubTopic(t,id))) throw staleReflection();
      const raw = repos.settings.getAll().topicMemory;
      if (!raw) return;
      let memory;
      try { memory = TopicMemorySchema.parse(JSON.parse(raw)); } catch { return; }
      const ideas = new Set(item.ideas.map(i => i.id));
      memory.allowed = memory.allowed.filter(t => t !== id);
      memory.hidden = memory.hidden.filter(i => !ideas.has(i));
      repos.settings.putMany({ topicMemory:JSON.stringify(memory) });
    })();
    return { ok: true };
  });
  router.get('/v1/topic-memory', () => {
    const raw = repos.settings.getAll().topicMemory;
    try { return TopicMemorySchema.parse(JSON.parse(raw ?? '{}')); }
    catch { return { enabled: false, home: false, allowed: [], hidden: [] }; }
  });
  router.put('/v1/topic-memory', req => {
    const data = TopicMemorySchema.parse(req.body);
    repos.settings.putMany({ topicMemory: JSON.stringify(data) });
    return data;
  });
}
