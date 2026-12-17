import { z } from 'zod';
import { DialogueInputSchema, MaterialKindSchema, MaterialSchema, PassageInputSchema, ReflectionInputSchema, SaveReflectionSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { discussReflection, locatePassage, reflectionDetail, resolveMaterial, saveReflection, staleReflection } from '../services/reflections';

export function registerReflectionRoutes(router: Router, { repos }: AppContext) {
  router.get('/v1/reflections', req => {
    const limit = req.url.searchParams.get('limit');
    return repos.reflections.list(limit === null ? -1 : z.coerce.number().int().min(1).max(100).parse(limit));
  });
  router.get('/v1/reflections/:id', req => reflectionDetail(repos, req.params.id!));
  router.post('/v1/reflections', req => saveReflection(repos, ReflectionInputSchema.parse(req.body)));
  router.put('/v1/reflections/:id', req => {
    const { content, revision } = SaveReflectionSchema.parse(req.body);
    return saveReflection(repos, content, req.params.id!, revision);
  });
  router.delete('/v1/reflections/:id', req => {
    if (!repos.reflections.remove(req.params.id!, z.coerce.number().int().positive().parse(req.url.searchParams.get('revision')))) throw staleReflection();
    return { ok: true };
  });
  router.post('/v1/reflections/:id/discuss', async req => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    req.res.once('close', cancel);
    try { return await discussReflection(repos, req.params.id!, DialogueInputSchema.parse(req.body), undefined, controller.signal); }
    finally { req.res.off('close', cancel); }
  });
  router.get('/v1/materials', req => {
    const filter = req.url.searchParams.get('kind');
    return repos.reflections.search((req.url.searchParams.get('q') ?? '').slice(0, 200), filter ? MaterialKindSchema.parse(filter) : undefined);
  });
  router.get('/v1/materials/:kind/:id', req => {
    const item = repos.reflections.material(MaterialKindSchema.parse(req.params.kind), req.params.id!);
    if (!item) throw notFound('来源已移除或被新版本替代。');
    return item;
  });
  router.post('/v1/materials/resolve', req => z.array(MaterialSchema).max(16).parse(req.body).map(item => resolveMaterial(repos, item) ?? null));
  router.post('/v1/materials/passage', req => {
    const data = PassageInputSchema.parse(req.body);
    const saved = MaterialSchema.safeParse(req.body);
    const location = locatePassage(repos, data, saved.success ? saved.data : undefined);
    if (!location) throw badRequest('未能唯一定位摘录。请选择同一段内的文字，重复的句子可多选几个字。');
    return location;
  });
}
