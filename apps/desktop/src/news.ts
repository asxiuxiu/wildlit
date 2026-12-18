interface Session { port: number; token: string }
interface SavedTurn { id: string; news?: { items: Array<{ url: string }> } }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** 仅打开本地服务已校验并保存在指定回复下的来源。渲染层不能自行指定一个外部地址。 */
export async function savedNewsPage(session: Session, target: unknown, topic: unknown, turn: unknown): Promise<string | undefined> {
  if (typeof topic !== 'string' || !uuid.test(topic) || typeof turn !== 'string' || !uuid.test(turn) ||
    typeof target !== 'string' || !/^https:\/\/[a-z0-9.-]+\//i.test(target) || /[\s\\]/.test(target)) return;
  try {
    const response = await fetch('http://127.0.0.1:' + session.port + '/v1/topics/' + topic, {
      headers: { 'X-Inkframe-Token': session.token }, redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return;
    const { turns } = await response.json() as { turns: SavedTurn[] };
    const source = turns.find(t => t.id === turn)?.news?.items.find(i => i.url === target);
    if (source) return new URL(source.url).href;
  } catch { return; }
}
