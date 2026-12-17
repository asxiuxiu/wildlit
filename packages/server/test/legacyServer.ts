import { bootstrap as start } from '../src/main';
import { buildRouter, serve } from '../src/app';
import { registerExerciseRoutes } from '../src/routes/exercises';
import { registerAttemptRoutes } from '../src/routes/attempts';

/** 仅历史数据回归测试使用的旧版路由，不在桌面或生产服务注册。 */
export function bootstrap(dir: string) {
  const boot = start(dir);
  const router = buildRouter(boot.ctx);
  registerExerciseRoutes(router, boot.ctx);
  registerAttemptRoutes(router, boot.ctx);
  const server = serve(boot.ctx, router);
  return { ...boot, server, close: () => { server.close(); boot.close(); } };
}
