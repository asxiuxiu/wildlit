import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * 进程内的假 GitHub：只实现同步用到的 REST 与 Git Data 接口（设备授权、仓库、blob/tree/commit/ref、Contents 初始化）。
 * 分支更新与真 GitHub 一样做快进检查，可以挂钩子在更新前插入别的设备的推送，模拟竞态。
 */

interface Commit { tree: string; parents: string[]; message: string }
interface Repo { fullName: string; private: boolean; branch: string; ref: string | null }

const sha1 = (data: Buffer | string): string => createHash('sha1').update(data).digest('hex');

export class FakeGitHub {
  readonly blobs = new Map<string, Buffer>();
  readonly trees = new Map<string, Map<string, string>>();
  readonly commits = new Map<string, Commit>();
  readonly repos = new Map<string, Repo>();
  readonly tokens = new Map<string, string>();
  /** 每次 PATCH ref 之前调用一次（调用后清空）：在这里插入别的设备的推送 */
  beforeNextPatch: (() => Promise<void>) | null = null;
  /** 让 commits 接口报告的提交数 */
  commitCountOverride: number | null = null;
  /** 设备授权：轮询第几次返回令牌 */
  devicePolls = 0;
  deviceToken = 'gho_device_token_000000000000000000';
  requests = 0;
  private server: Server | null = null;
  base = '';

  addUser(token: string, login: string): void {
    this.tokens.set(token, login);
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => { void this.handle(req, res); });
    await new Promise<void>((done) => this.server!.listen(0, '127.0.0.1', () => done()));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.base;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((done) => this.server?.close(() => done()) ?? done());
  }

  /** 当前分支上的文件：路径 → 内容 */
  files(fullName: string): Map<string, Buffer> {
    const repo = this.repos.get(fullName);
    const out = new Map<string, Buffer>();
    if (!repo?.ref) return out;
    for (const [path, sha] of this.trees.get(this.commits.get(repo.ref)!.tree)!) out.set(path, this.blobs.get(sha)!);
    return out;
  }

  head(fullName: string): Commit | null {
    const ref = this.repos.get(fullName)?.ref;
    return ref ? this.commits.get(ref)! : null;
  }

  /** 绕过接口直接改云端（模拟别的版本的墨构写入） */
  writeFile(fullName: string, path: string, content: Buffer): void {
    const repo = this.repos.get(fullName)!;
    const files = new Map(repo.ref ? this.trees.get(this.commits.get(repo.ref)!.tree)! : []);
    files.set(path, this.putBlob(content));
    const tree = this.putTree(files);
    repo.ref = this.putCommit({ tree, parents: repo.ref ? [repo.ref] : [], message: 'external' });
  }

  private putBlob(content: Buffer): string {
    const sha = sha1(Buffer.concat([Buffer.from(`blob ${content.length}\0`), content]));
    this.blobs.set(sha, content);
    return sha;
  }

  private putTree(files: Map<string, string>): string {
    const sha = sha1(JSON.stringify([...files].sort()));
    this.trees.set(sha, files);
    return sha;
  }

  private putCommit(commit: Commit): string {
    const sha = sha1(JSON.stringify({ ...commit, n: this.commits.size }));
    this.commits.set(sha, commit);
    return sha;
  }

  private ancestors(sha: string): Set<string> {
    const out = new Set<string>();
    const stack = [sha];
    while (stack.length) {
      const next = stack.pop()!;
      if (out.has(next)) continue;
      out.add(next);
      stack.push(...(this.commits.get(next)?.parents ?? []));
    }
    return out;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.requests += 1;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
    const url = new URL(req.url ?? '/', this.base);
    const send = (status: number, data: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    const method = req.method ?? 'GET';
    const path = url.pathname;

    if (method === 'POST' && path === '/login/device/code') return send(200, { device_code: 'dc', user_code: 'ABCD-1234', verification_uri: `${this.base}/login/device`, expires_in: 900, interval: 1 });
    if (method === 'POST' && path === '/login/oauth/access_token') {
      this.devicePolls += 1;
      if (this.devicePolls < 2) return send(200, { error: 'authorization_pending' });
      this.addUser(this.deviceToken, 'device-user');
      return send(200, { access_token: this.deviceToken, token_type: 'bearer' });
    }

    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const login = auth ? this.tokens.get(auth) : undefined;
    if (!login) return send(401, { message: 'Bad credentials' });

    if (method === 'GET' && path === '/user') return send(200, { login });
    const repoJson = (repo: Repo) => ({ full_name: repo.fullName, private: repo.private, default_branch: repo.branch, html_url: `https://github.com/${repo.fullName}`, updated_at: null, permissions: { push: true } });
    if (method === 'GET' && path === '/user/repos') return send(200, [...this.repos.values()].filter((repo) => repo.fullName.startsWith(`${login}/`)).map(repoJson));
    if (method === 'POST' && path === '/user/repos') {
      const fullName = `${login}/${String(body.name)}`;
      if (this.repos.has(fullName)) return send(422, { message: 'name already exists on this account' });
      const repo: Repo = { fullName, private: body.private === true, branch: 'main', ref: null };
      this.repos.set(fullName, repo);
      if (body.auto_init) this.writeFile(fullName, 'README.md', Buffer.from('# init\n'));
      return send(201, repoJson(repo));
    }

    const match = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    if (!match) return send(404, { message: 'Not Found' });
    const repo = this.repos.get(match[1]!);
    if (!repo || !repo.fullName.startsWith(`${login}/`)) return send(404, { message: 'Not Found' });
    const rest = match[2] ?? '';

    if (method === 'GET' && rest === '') return send(200, repoJson(repo));
    if (method === 'GET' && rest === `/git/ref/heads/${repo.branch}`) {
      if (!repo.ref) return send(409, { message: 'Git Repository is empty.' });
      return send(200, { object: { sha: repo.ref } });
    }
    let m = /^\/git\/commits\/([0-9a-f]+)$/.exec(rest);
    if (method === 'GET' && m) {
      const commit = this.commits.get(m[1]!);
      return commit ? send(200, { sha: m[1], tree: { sha: commit.tree }, parents: commit.parents.map((sha) => ({ sha })) }) : send(404, { message: 'Not Found' });
    }
    m = /^\/git\/trees\/([0-9a-f]+)$/.exec(rest);
    if (method === 'GET' && m) {
      const tree = this.trees.get(m[1]!);
      return tree ? send(200, { sha: m[1], tree: [...tree].map(([p, sha]) => ({ path: p, sha, type: 'blob', mode: '100644' })), truncated: false }) : send(404, { message: 'Not Found' });
    }
    m = /^\/git\/blobs\/([0-9a-f]+)$/.exec(rest);
    if (method === 'GET' && m) {
      const blob = this.blobs.get(m[1]!);
      return blob ? send(200, { sha: m[1], content: blob.toString('base64').replace(/(.{60})/g, '$1\n'), encoding: 'base64' }) : send(404, { message: 'Not Found' });
    }
    if (method === 'POST' && rest === '/git/blobs') {
      if (!repo.ref) return send(409, { message: 'Git Repository is empty.' });
      return send(201, { sha: this.putBlob(Buffer.from(String(body.content), 'base64')) });
    }
    if (method === 'POST' && rest === '/git/trees') {
      const files = new Map(body.base_tree ? this.trees.get(String(body.base_tree)) ?? [] : []);
      for (const entry of body.tree as Array<{ path: string; sha: string | null }>) {
        if (entry.sha === null) files.delete(entry.path);
        else files.set(entry.path, entry.sha);
      }
      return send(201, { sha: this.putTree(files) });
    }
    if (method === 'POST' && rest === '/git/commits') return send(201, { sha: this.putCommit({ tree: String(body.tree), parents: body.parents as string[], message: String(body.message) }) });
    if (method === 'PATCH' && rest === `/git/refs/heads/${repo.branch}`) {
      const hook = this.beforeNextPatch;
      this.beforeNextPatch = null;
      if (hook) await hook();
      const next = String(body.sha);
      if (!body.force && repo.ref && !this.ancestors(next).has(repo.ref)) return send(422, { message: 'Update is not a fast forward' });
      repo.ref = next;
      return send(200, { object: { sha: next } });
    }
    if (method === 'PUT' && rest === '/contents/README.md') {
      this.writeFile(repo.fullName, 'README.md', Buffer.from(String(body.content), 'base64'));
      return send(201, {});
    }
    if (method === 'GET' && rest === '/commits') {
      const count = this.commitCountOverride ?? (repo.ref ? this.ancestors(repo.ref).size : 0);
      return send(200, [{}], count > 1 ? { Link: `<${this.base}${path}?per_page=1&page=2>; rel="next", <${this.base}${path}?per_page=1&page=${count}>; rel="last"` } : {});
    }
    return send(404, { message: `fake: ${method} ${path}` });
  }
}
