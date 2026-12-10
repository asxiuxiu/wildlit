import { Server } from 'node:net';
import { FETCH_BAD_PORTS } from '../src/listen';

/**
 * 测试里的本地服务与假模型都用 listen(0)；分到 fetch 禁用的端口时 fetch 直接报「bad port」（S8 §0.2）。
 * 这里让 listen(0) 分到禁用端口时自动换一个，测试代码不用各自处理。产品代码走 src/listen.ts。
 */
const original = Server.prototype.listen;
Server.prototype.listen = function patched(this: Server, ...args: unknown[]) {
  const [port, host, callback] = args as [unknown, unknown, unknown];
  if (port !== 0 || typeof host !== 'string' || typeof callback !== 'function') return original.apply(this, args as never);
  const retry = (): void => {
    original.call(this, 0, host, () => {
      const address = this.address();
      if (address && typeof address === 'object' && FETCH_BAD_PORTS.has(address.port)) { this.close(() => retry()); return; }
      (callback as () => void)();
    });
  };
  retry();
  return this;
} as typeof Server.prototype.listen;
