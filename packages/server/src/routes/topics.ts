import { createWorld } from '../services/createWorld';
import { setImmediate } from 'node:timers/promises';
import { hasRecallScope, RecallHistoryQuerySchema, TopicDirectoryQuerySchema, TopicExcerptQuerySchema } from '@inkframe/shared';
import { recallHistory } from '../services/recallHistory';
import { z } from 'zod';
import { scrubTopic } from '@inkframe/core';
import { localMemory, previewConversation, recallCount, saveLocalMemory, stopStaleRecall } from '../services/topicRecall';
import { inspectReferences } from '../services/inspectReferences';
import { CreateWorldSchema, InspectReferencesSchema, StudioReferenceSchema, TopicEditSchema, TopicMemorySchema, TopicPersonasSchema, TopicRequestSchema, TopicSourceSchema, TopicStartSchema } from '@inkframe/shared';
import { readPersonas, savePersonas } from '../services/topicPersonas';
import type { AppContext } from '../context';
import type { Router } from '../router';
import { badRequest } from '../http';
import { changeTopic, currentTopic, runTopic, sourceNow, startTurn } from '../services/topics';
import { staleReflection } from '../services/reflections';

function validateImage(image: string) {
  const bytes = Buffer.from(image.split(',')[1]!, 'base64');
  if (bytes.length < 30 || bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,15) !== 'WEBPVP8' ||
      bytes.readUInt32LE(4) + 8 !== bytes.length) throw badRequest('图片不可用，请重新选择。');
}

export function registerTopicRoutes(router: Router, { repos }: AppContext) {
  router.get('/v1/topic-personas', () => readPersonas(repos));
  router.put('/v1/topic-personas', req => savePersonas(repos,TopicPersonasSchema.parse(req.body)));
  router.post('/v1/worlds', req => createWorld(repos,CreateWorldSchema.parse(req.body)));
  router.get('/v1/topics', () => repos.topics.list());
  // 搜索词只放请求体，不进入 URL。白名单和卡片权限不接受客户端传值。
  router.query('/v1/topic-directory', async req => {
    const query = TopicDirectoryQuerySchema.parse(req.body);
    const read = () => {
      const memory = query.scope === 'recall' ? localMemory(repos) : undefined;
      const listed = memory && [...memory.recall ?? [], ...memory.recallExcluded ?? []];
      return repos.topics.directory(query,listed,96);
    };
    let page = read();
    // 稀疏正文搜索按批让出事件循环。关闭弹窗或更换搜索词后不再扫描剩余话题。
    while (!page.items.length && page.next && !req.res.destroyed) {
      query.cursor = page.next;
      await setImmediate();
      page = read();
    }
    return page;
  });
  router.query('/v1/topic-excerpts', async req => {
    const query = TopicExcerptQuerySchema.parse(req.body);
    let page = repos.topics.excerpts(query,96);
    while (!page.items.length && page.next && !req.res.destroyed) {
      query.cursor = page.next;
      await setImmediate();
      page = repos.topics.excerpts(query,96);
    }
    return page;
  });
  router.query('/v1/topic-recall-history', req => recallHistory(repos,RecallHistoryQuerySchema.parse(req.body)));
  router.get('/v1/topic-memory/count/:id', req =>
    recallCount(repos,z.string().uuid().parse(req.params.id)));
  router.get('/v1/topic-reminders', () => repos.topics.reminders(localMemory(repos)));
  router.get('/v1/topics/:id', req => currentTopic(repos,req.params.id!));
  // 参考板不加入 Topic，预览、模型、工作区导出和同步均不会隐式包含附件。
  const board = '/v1/topics/:id/references';
  router.get(board, req => repos.studioReferences.list(currentTopic(repos,req.params.id!).id));
  router.post(board + '/inspect', async req => {
    const controller = new AbortController();
    const stop = () => controller.abort();
    req.res.once('close',stop);
    try { return await inspectReferences(repos,req.params.id!,InspectReferencesSchema.parse(req.body),controller.signal); }
    finally { req.res.off('close',stop); }
  });
  router.put(board, req => {
    const { id } = currentTopic(repos,req.params.id!);
    const item = StudioReferenceSchema.parse(req.body);
    if (item.image) validateImage(item.image);
    const saved = repos.studioReferences.save(id,item);
    if (!saved) throw staleReflection();
    return saved;
  });
  router.delete(board + '/:reference', req => {
    const revision = z.coerce.number().int().positive().parse(req.url.searchParams.get('revision'));
    if (!repos.studioReferences.remove(req.params.id!,req.params.reference!,revision)) throw staleReflection();
    return { ok:true };
  });
  router.post('/v1/topics', req => startTurn(repos,TopicStartSchema.parse(req.body)));
  router.query('/v1/topics/preview', req => {
    const input = TopicStartSchema.parse(req.body);
    const topic = startTurn(repos,input,true);
    return previewConversation(repos,topic,topic.turns.find(t => t.id === input.turnId)!,true,input.previewModel);
  });
  router.query('/v1/topics/resolve', req => z.array(TopicSourceSchema).max(300).parse(req.body).map(link => sourceNow(repos,link) ?? null));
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
      if (memory.recall) memory.recall = memory.recall.filter(t => t !== id);
      if (memory.recallExcluded) memory.recallExcluded = memory.recallExcluded.filter(t => t !== id);
      if (!hasRecallScope(memory)) delete memory.recipient;
      if (memory.dismissed) memory.dismissed = memory.dismissed.filter(r=>r.inTopic !== id && r.topicId !== id);
      memory.revision = (memory.revision ?? 0) + 1;
      memory.hidden = memory.hidden.filter(i => !ideas.has(i));
      repos.settings.putMany({ topicMemory:JSON.stringify(memory) });
    })();
    stopStaleRecall(repos);
    localMemory(repos);
    return { ok: true };
  });
  router.get('/v1/topic-memory', () => localMemory(repos));
  router.put('/v1/topic-memory', req => {
    return saveLocalMemory(repos,TopicMemorySchema.parse(req.body));
  });
}
