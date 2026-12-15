import type { z } from 'zod';
import {
  SyncCreateRepoRequestSchema, SyncPassphraseRequestSchema, SyncResetRemoteRequestSchema, SyncResolveRequestSchema, SyncSelectRepoRequestSchema,
  SyncSettingsPatchSchema, SyncSetupRequestSchema, SyncTokenRequestSchema, SyncUnlockRequestSchema,
} from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, HttpError } from '../http';
import type { Router } from '../router';
import type { SyncService } from '../sync/service';

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, message: string): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw badRequest(message, parsed.error.issues);
  return parsed.data as z.infer<T>;
}

const SYNC_KEY = /^[0-9a-f]{16}$/;

export function registerSyncRoutes(router: Router, ctx: AppContext): void {
  const service = async (): Promise<SyncService> => {
    if (!ctx.sync) throw new HttpError(404, 'NOT_FOUND', '同步不可用');
    await ctx.sync.ready();
    return ctx.sync;
  };
  const key = (value: string | undefined): string => {
    if (!value || !SYNC_KEY.test(value)) throw badRequest('同步键不合法');
    return value;
  };

  router.get('/v1/sync', async () => (await service()).status());
  router.put('/v1/sync/settings', async (request) => (await service()).updateSettings(parse(SyncSettingsPatchSchema, request.body, '同步设置不合法')));

  router.post('/v1/sync/auth/device', async () => (await service()).startDeviceAuth());
  router.post('/v1/sync/auth/cancel', async () => (await service()).cancelAuth());
  router.post('/v1/sync/auth/token', async (request) => (await service()).useToken(parse(SyncTokenRequestSchema, request.body, '令牌格式不对').token));

  router.get('/v1/sync/repos', async () => (await service()).listRepos());
  router.post('/v1/sync/repos', async (request) => (await service()).createRepo(parse(SyncCreateRepoRequestSchema, request.body, '仓库名不合法').name));
  router.post('/v1/sync/repo/back', async () => (await service()).backToRepos());
  router.post('/v1/sync/repo', async (request) => (await service()).selectRepo(parse(SyncSelectRepoRequestSchema, request.body, '仓库名不合法').fullName));

  router.post('/v1/sync/setup', async (request) => (await service()).setup(parse(SyncSetupRequestSchema, request.body, '同步口令至少 8 位').passphrase));
  router.post('/v1/sync/unlock', async (request) => (await service()).unlock(parse(SyncUnlockRequestSchema, request.body, '请输入同步口令或恢复码')));
  router.post('/v1/sync/now', async () => (await service()).syncNow());

  router.get('/v1/sync/books', async () => (await service()).books());
  router.post('/v1/sync/books/:key/download', async (request) => (await service()).downloadBook(key(request.params.key)));
  router.post('/v1/sync/books/:key/resolve', async (request) => (await service()).resolveBook(key(request.params.key), parse(SyncResolveRequestSchema, request.body, '请选择以哪边为准').keep));
  router.delete('/v1/sync/books/:key', async (request) => (await service()).deleteRemoteBook(key(request.params.key)));

  router.get('/v1/sync/devices', async () => (await service()).devices());
  router.delete('/v1/sync/devices/:id', async (request) => {
    const id = request.params.id ?? '';
    if (!/^[0-9a-f]{16}$/.test(id)) throw badRequest('设备 ID 不合法');
    return (await service()).removeDevice(id);
  });
  router.get('/v1/sync/log', async () => (await service()).logs());

  router.post('/v1/sync/passphrase', async (request) => (await service()).changePassphrase(parse(SyncPassphraseRequestSchema, request.body, '同步口令至少 8 位')));
  router.post('/v1/sync/recovery-code', async () => (await service()).regenerateRecoveryCode());
  router.post('/v1/sync/disconnect', async () => (await service()).disconnect());
  router.post('/v1/sync/reset-remote', async (request) => {
    const body = parse(SyncResetRemoteRequestSchema, request.body, '请输入仓库全名和新的同步口令');
    return (await service()).resetRemote(body.confirm, body.passphrase);
  });
}
