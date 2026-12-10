import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * fetch 规范（WHATWG Fetch「bad port」）与 Chromium 都拒绝连接这些端口：渲染层会报 ERR_UNSAFE_PORT，Node 的 fetch 报「bad port」。
 * Windows 的动态端口范围可以从 1024 开始（`netsh int ipv4 show dynamicport tcp`），listen(0) 偶尔就会分到其中之一，
 * 表现为本地服务明明在跑、界面却连不上（S8 §0.2 的偶发问题，已复现）。
 */
export const FETCH_BAD_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143,
  161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** 在本机回环地址上监听一个 fetch 能连的随机端口；分到禁用端口就关掉重来 */
export async function listenLocal(server: Server, host = '127.0.0.1', attempts = 20): Promise<number> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error);
      server.once('error', onError);
      server.listen(0, host, () => { server.off('error', onError); resolve(); });
    });
    const { port } = server.address() as AddressInfo;
    if (!FETCH_BAD_PORTS.has(port)) return port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  throw new Error('找不到可用的本地端口');
}
