import { z } from 'zod';
import { GenerateMediaSchema, SaveMediaProfileSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { deleteMediaProfile, generateMedia, mediaProfiles, saveMediaProfile } from '../services/media';
import { currentTopic } from '../services/topics';

export function registerMediaRoutes(router: Router, { repos }: AppContext) {
  router.get('/v1/media-profiles', () => mediaProfiles(repos));
  router.put('/v1/media-profiles', req => {
    const parsed = SaveMediaProfileSchema.safeParse(req.body);
    if (!parsed.success) throw badRequest('请检查服务名、模型或工具参数。地址请填 HTTPS 或本机 HTTP，密钥单独填写。');
    return saveMediaProfile(repos,parsed.data);
  });
  router.delete('/v1/media-profiles/:profile', req => deleteMediaProfile(repos,req.params.profile!,
    z.coerce.number().int().positive().parse(req.url.searchParams.get('revision'))));

  const media = '/v1/topics/:id/media';
  router.get(media, req => repos.media.list(currentTopic(repos,req.params.id!).id));
  router.get(media + '/:asset', req => {
    const file = repos.media.get(req.params.id!,req.params.asset!);
    if (!file) throw notFound('素材已移除，请重新打开。');
    req.res.writeHead(200,{
      'Access-Control-Allow-Origin':'*','Content-Type':file.asset.mime,'Content-Length':file.payload.length,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    });
    req.res.end(file.payload);
  });
  router.delete(media + '/:asset', req => {
    if (!repos.media.remove(req.params.id!,req.params.asset!)) throw notFound('素材已移除，请重新打开。');
    return { ok:true };
  });
  router.post(media, async req => {
    const controller = new AbortController();
    const stop = () => controller.abort();
    req.res.once('close',stop);
    try { return await generateMedia(repos,req.params.id!,GenerateMediaSchema.parse(req.body),controller.signal); }
    finally { req.res.off('close',stop); }
  });
}
