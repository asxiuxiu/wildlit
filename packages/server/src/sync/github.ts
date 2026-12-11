import type { Transport } from './transport';

/**
 * GitHub：设备授权、仓库、Git Data API（blob → tree → commit → 带前置检查地更新分支）。
 * Client ID 和 slug 来自 GITHUB_APP 或环境变量；没有配置时只能用个人访问令牌（SYNC.md 第十三节）。
 */

export interface GitHubConfig {
  apiBase: string;
  webBase: string;
  clientId: string | null;
  appSlug: string | null;
}

/** 发布前填入注册好的 GitHub App（SYNC.md 第十三节）；环境变量可以覆盖，便于开发与测试 */
export const GITHUB_APP: { clientId: string | null; appSlug: string | null } = { clientId: null, appSlug: null };

export function githubConfig(): GitHubConfig {
  return {
    apiBase: (process.env.INKFRAME_GITHUB_API ?? 'https://api.github.com').replace(/\/$/, ''),
    webBase: (process.env.INKFRAME_GITHUB_WEB ?? 'https://github.com').replace(/\/$/, ''),
    clientId: (process.env.INKFRAME_GITHUB_CLIENT_ID ?? GITHUB_APP.clientId) || null,
    appSlug: (process.env.INKFRAME_GITHUB_APP_SLUG ?? GITHUB_APP.appSlug) || null,
  };
}

/** kind：auth 令牌失效；access 没权限或仓库不存在；rate 限额；conflict 推送被拒（非快进）；empty 空仓库；server 5xx */
export type GitHubErrorKind = 'auth' | 'access' | 'rate' | 'conflict' | 'empty' | 'server' | 'other';

export class GitHubError extends Error {
  constructor(readonly kind: GitHubErrorKind, readonly status: number, message: string, readonly resetAt: number | null = null) {
    super(message);
  }
}

export interface RepoInfo { fullName: string; private: boolean; defaultBranch: string; writable: boolean; url: string; updatedAt: string | null }
export interface TreeEntry { path: string; sha: string }
export interface DeviceCode { deviceCode: string; userCode: string; verificationUri: string; expiresIn: number; interval: number }
export type DevicePoll = { token: string } | { pending: true; slowDown: boolean } | { error: string };

interface RawRepo { full_name: string; private: boolean; default_branch?: string; html_url: string; updated_at?: string | null; permissions?: { push?: boolean } }

const toRepo = (raw: RawRepo): RepoInfo => ({ fullName: raw.full_name, private: raw.private, defaultBranch: raw.default_branch ?? 'main', writable: raw.permissions?.push !== false, url: raw.html_url, updatedAt: raw.updated_at ?? null });

export class GitHubClient {
  constructor(private readonly transport: Transport, private readonly config: GitHubConfig, private readonly token: () => string | null) {}

  private async call<T>(method: string, path: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<{ data: T; headers: Record<string, string> }> {
    const token = this.token();
    const headers: Record<string, string> = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await this.transport({ method, url: `${this.config.apiBase}${path}`, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = response.body.toString('utf8');
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (response.status >= 200 && response.status < 300) return { data: data as T, headers: response.headers };
    const message = (data as { message?: string } | null)?.message ?? `HTTP ${response.status}`;
    const remaining = response.headers['x-ratelimit-remaining'];
    const reset = Number(response.headers['x-ratelimit-reset']);
    if (response.status === 429 || ((response.status === 403) && remaining === '0')) throw new GitHubError('rate', response.status, message, Number.isFinite(reset) ? reset * 1000 : null);
    if (response.status === 401) throw new GitHubError('auth', 401, message);
    if (response.status === 403 || response.status === 404) throw new GitHubError('access', response.status, message);
    if (response.status === 409 && /empty/i.test(message)) throw new GitHubError('empty', 409, message);
    if (response.status === 409 || (response.status === 422 && /fast.?forward|reference/i.test(message))) throw new GitHubError('conflict', response.status, message);
    if (response.status >= 500) throw new GitHubError('server', response.status, message);
    throw new GitHubError('other', response.status, message);
  }

  /* ---------- 设备授权 ---------- */

  private async oauth<T>(path: string, form: Record<string, string>): Promise<T> {
    const response = await this.transport({ method: 'POST', url: `${this.config.webBase}${path}`, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    if (response.status >= 500) throw new GitHubError('server', response.status, `HTTP ${response.status}`);
    try { return JSON.parse(response.body.toString('utf8')) as T; } catch { throw new GitHubError('other', response.status, 'GitHub 返回的授权信息无法解析'); }
  }

  async startDeviceFlow(): Promise<DeviceCode> {
    if (!this.config.clientId) throw new GitHubError('other', 0, '没有配置 GitHub App');
    const raw = await this.oauth<{ device_code?: string; user_code?: string; verification_uri?: string; expires_in?: number; interval?: number; error_description?: string }>('/login/device/code', { client_id: this.config.clientId });
    if (!raw.device_code || !raw.user_code) throw new GitHubError('other', 0, raw.error_description ?? '无法开始设备授权');
    return { deviceCode: raw.device_code, userCode: raw.user_code, verificationUri: raw.verification_uri ?? `${this.config.webBase}/login/device`, expiresIn: raw.expires_in ?? 900, interval: raw.interval ?? 5 };
  }

  async pollDeviceFlow(deviceCode: string): Promise<DevicePoll> {
    const raw = await this.oauth<{ access_token?: string; error?: string; error_description?: string }>('/login/oauth/access_token', { client_id: this.config.clientId ?? '', device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (raw.access_token) return { token: raw.access_token };
    if (raw.error === 'authorization_pending') return { pending: true, slowDown: false };
    if (raw.error === 'slow_down') return { pending: true, slowDown: true };
    if (raw.error === 'expired_token') return { error: '验证码已过期，请重新开始' };
    if (raw.error === 'access_denied') return { error: '你在 GitHub 上取消了授权' };
    return { error: raw.error_description ?? raw.error ?? '授权失败' };
  }

  installUrl(): string | null {
    return this.config.appSlug ? `${this.config.webBase}/apps/${this.config.appSlug}/installations/new` : null;
  }

  /* ---------- 账号与仓库 ---------- */

  async user(): Promise<{ login: string }> {
    return (await this.call<{ login: string }>('GET', '/user')).data;
  }

  async listRepos(): Promise<RepoInfo[]> {
    const out: RepoInfo[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const { data } = await this.call<RawRepo[]>('GET', `/user/repos?per_page=100&sort=updated&page=${page}`);
      out.push(...data.map(toRepo));
      if (data.length < 100) break;
    }
    return out;
  }

  async createRepo(name: string): Promise<RepoInfo> {
    return toRepo((await this.call<RawRepo>('POST', '/user/repos', { name, private: true, auto_init: true, description: '墨构 INKFRAME 加密同步数据（请勿手动修改）' })).data);
  }

  async repo(fullName: string): Promise<RepoInfo> {
    return toRepo((await this.call<RawRepo>('GET', `/repos/${fullName}`)).data);
  }

  /* ---------- Git Data ---------- */

  /** 分支当前提交与它的树；空仓库返回 null */
  async head(fullName: string, branch: string): Promise<{ commit: string; tree: string } | null> {
    try {
      const ref = (await this.call<{ object: { sha: string } }>('GET', `/repos/${fullName}/git/ref/heads/${encodeURIComponent(branch)}`)).data;
      const commit = (await this.call<{ tree: { sha: string } }>('GET', `/repos/${fullName}/git/commits/${ref.object.sha}`)).data;
      return { commit: ref.object.sha, tree: commit.tree.sha };
    } catch (error) {
      if (error instanceof GitHubError && (error.kind === 'empty' || (error.kind === 'access' && error.status === 404))) {
        // 404 可能是仓库没了，也可能是分支还没有提交：再确认仓库在不在
        await this.repo(fullName);
        return null;
      }
      throw error;
    }
  }

  async tree(fullName: string, sha: string): Promise<TreeEntry[]> {
    const { data } = await this.call<{ tree: Array<{ path: string; sha: string; type: string }>; truncated?: boolean }>('GET', `/repos/${fullName}/git/trees/${sha}?recursive=1`);
    if (data.truncated) throw new GitHubError('other', 0, '仓库文件太多，GitHub 截断了文件列表');
    return data.tree.filter((entry) => entry.type === 'blob').map((entry) => ({ path: entry.path, sha: entry.sha }));
  }

  async blob(fullName: string, sha: string): Promise<Buffer> {
    const { data } = await this.call<{ content: string; encoding: string }>('GET', `/repos/${fullName}/git/blobs/${sha}`);
    return Buffer.from(data.content.replace(/\n/g, ''), data.encoding === 'base64' ? 'base64' : 'utf8');
  }

  async createBlob(fullName: string, content: Buffer): Promise<string> {
    return (await this.call<{ sha: string }>('POST', `/repos/${fullName}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' })).data.sha;
  }

  /** files：path → blob sha；null 表示删除 */
  async createTree(fullName: string, base: string | null, files: Record<string, string | null>): Promise<string> {
    const tree = Object.entries(files).map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha }));
    return (await this.call<{ sha: string }>('POST', `/repos/${fullName}/git/trees`, base ? { base_tree: base, tree } : { tree })).data.sha;
  }

  async createCommit(fullName: string, message: string, tree: string, parents: string[]): Promise<string> {
    return (await this.call<{ sha: string }>('POST', `/repos/${fullName}/git/commits`, { message, tree, parents })).data.sha;
  }

  /** 不带 force：别的设备先推了就是 conflict */
  async updateRef(fullName: string, branch: string, sha: string, force = false): Promise<void> {
    await this.call('PATCH', `/repos/${fullName}/git/refs/heads/${encodeURIComponent(branch)}`, { sha, force });
  }

  /** 空仓库没法用 Git Data API：先用 Contents API 写一个 README 初始化分支 */
  async initEmpty(fullName: string, branch: string, readme: string): Promise<void> {
    await this.call('PUT', `/repos/${fullName}/contents/README.md`, { message: 'init', content: Buffer.from(readme, 'utf8').toString('base64'), branch });
  }

  /** 提交数：用分页的最后一页页码估计 */
  async commitCount(fullName: string, branch: string): Promise<number> {
    const { data, headers } = await this.call<unknown[]>('GET', `/repos/${fullName}/commits?sha=${encodeURIComponent(branch)}&per_page=1`);
    const last = /[?&]page=(\d+)>; rel="last"/.exec(headers.link ?? '');
    return last ? Number(last[1]) : data.length;
  }
}
