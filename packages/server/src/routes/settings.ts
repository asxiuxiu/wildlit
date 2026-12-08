import { SettingsPatchSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { getSettings, updateSettings } from '../services/library';

export function registerSettingsRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/settings', () => getSettings(ctx));

  router.put('/v1/settings', (request) => {
    const parsed = SettingsPatchSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('设置参数不合法', parsed.error.issues);
    return updateSettings(ctx, parsed.data);
  });
}
