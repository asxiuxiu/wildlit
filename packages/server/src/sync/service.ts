import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { knownSchemaVersion } from '@inkframe/db';
import type {
  SyncBook, SyncDevice, SyncIssue, SyncLogEntry, SyncPassphraseRequest, SyncRepoList, SyncRepoRef, SyncSelectRepoResponse,
  SyncSettings, SyncSettingsPatch, SyncState, SyncStatus, SyncUnlockRequest,
} from '@inkframe/shared';
import type { AppContext } from '../context';
import { HttpError } from '../http';
import { diag } from '../diagnostics';
import { decryptApiKey, deleteApiKey, encryptApiKey } from '../secrets';
import { removeBook } from '../services/library';
import { createBackupSync, type WorkspacePaths } from '../workspace/backup';
import { buildKeyFile, decryptFile, encryptFile, formatRecoveryCode, keyId, newRecoveryCode, randomKey, rewrapPassphrase, rewrapRecovery, SCRYPT_DEFAULT, SyncCryptoError, unlockWithPassphrase, unlockWithRecovery, type KeyFile, type ScryptParams } from './crypto';
import { emptyManifest, PATHS, README, Remote, runRound, SyncHalt, checkVersion, type DeviceDoc, type Manifest, type RemoteView } from './engine';
import { GitHubClient, GitHubError, githubConfig, type GitHubConfig } from './github';
import { SyncStore } from './store';
import { createTransport, NetworkError, type Transport } from './transport';

/** 令牌与数据密钥：系统安全存储，不进数据库、备份、日志 */
export interface SyncSecrets {
  get(id: string): Promise<string | null>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
}

export const SECRET_TOKEN = 'sync-github-token';
export const SECRET_DEK = 'sync-dek';

export const defaultSyncSecrets: SyncSecrets = {
  get: async (id) => { try { return (await decryptApiKey(id)) || null; } catch { return null; } },
  set: async (id, value) => { await encryptApiKey(id, value); },
  delete: async (id) => { try { await deleteApiKey(id); } catch { /* 没存过 */ } },
};

export interface SyncOptions {
  secrets?: SyncSecrets;
  github?: GitHubConfig;
  transport?: Transport;
  scrypt?: ScryptParams;
  /** 关掉自动调度（测试里手动触发） */
  schedule?: boolean;
}

const STARTUP_DELAY = 5_000;
const INTERVAL = 10 * 60_000;
const CHANGE_DELAY = 20_000;
const BACKOFF = [60_000, 120_000, 300_000, 600_000];

interface AuthFlow {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  interval: number;
  error: string | null;
  timer: NodeJS.Timeout | null;
}

const step = (message: string): HttpError => new HttpError(409, 'SYNC_STEP', message);

export class SyncService {
  readonly store: SyncStore;
  private readonly secrets: SyncSecrets;
  private readonly config: GitHubConfig;
  private readonly transport: Transport;
  private readonly scrypt: ScryptParams;
  private readonly scheduleEnabled: boolean;
  private readonly gh: GitHubClient;
  private token: string | null = null;
  private dek: Buffer | null = null;
  private auth: AuthFlow | null = null;
  private state: SyncState | null = null;
  private issue: SyncIssue | null = null;
  private scopeIssues: SyncIssue[] = [];
  private running: Promise<SyncLogEntry> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private changeTimer: NodeJS.Timeout | null = null;
  private nextAt: number | null = null;
  private failures = 0;
  private readonly forceLocal = new Set<string>();
  private readonly loaded: Promise<void>;
  private stopped = false;

  constructor(private readonly ctx: AppContext, private readonly backupPaths: WorkspacePaths, options: SyncOptions = {}) {
    this.store = new SyncStore(ctx.repos.db);
    this.secrets = options.secrets ?? defaultSyncSecrets;
    this.config = options.github ?? githubConfig();
    this.transport = options.transport ?? createTransport(() => this.settings().proxy);
    this.scrypt = options.scrypt ?? SCRYPT_DEFAULT;
    this.scheduleEnabled = options.schedule ?? true;
    this.gh = new GitHubClient(this.transport, this.config, () => this.token);
    this.loaded = this.load();
  }

  private async load(): Promise<void> {
    // 从没连接过同步就不去碰安全存储
    if (!this.store.get('account') && !this.store.get('keyId')) return;
    this.token = await this.secrets.get(SECRET_TOKEN);
    const dek = await this.secrets.get(SECRET_DEK);
    this.dek = dek ? Buffer.from(dek, 'base64') : null;
    if (this.dek && this.dek.length !== 32) this.dek = null;
    if (this.phase() === 'ready') {
      this.state = this.dek && keyId(this.dek) === this.store.get<string>('keyId') ? 'idle' : 'needs_passphrase';
      if (!this.token) this.state = 'needs_auth';
      if (this.state === 'needs_passphrase') this.issue = { code: 'SYNC_KEY_CHANGED', message: '这台设备保存的同步密钥读不出来了，请重新输入同步口令', scope: null };
      if (this.state === 'needs_auth') this.issue = { code: 'SYNC_AUTH', message: '这台设备保存的 GitHub 授权读不出来了，请重新连接', scope: null };
    }
  }

  ready(): Promise<void> {
    return this.loaded;
  }

  /** 启动后 5 秒同步一次，之后每 10 分钟一次 */
  start(): void {
    void this.loaded.then(() => {
      if (this.stopped || !this.autoActive()) return;
      this.plan(STARTUP_DELAY, 'startup');
    });
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.auth?.timer) clearTimeout(this.auth.timer);
  }

  /** 本机有改动：约 20 秒后同步 */
  touch(): void {
    if (!this.autoActive()) return;
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => { this.changeTimer = null; void this.trigger('change'); }, CHANGE_DELAY);
    this.changeTimer.unref();
  }

  private autoActive(): boolean {
    return this.scheduleEnabled && !this.stopped && this.phase() === 'ready' && this.settings().auto && this.state !== 'needs_auth' && this.state !== 'needs_passphrase' && this.state !== 'upgrade_required';
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.timer = null;
    this.changeTimer = null;
    this.nextAt = null;
  }

  private plan(ms: number, reason: string): void {
    if (!this.autoActive()) { this.nextAt = null; return; }
    if (this.timer) clearTimeout(this.timer);
    this.nextAt = Date.now() + ms;
    this.timer = setTimeout(() => { this.timer = null; this.nextAt = null; void this.trigger(reason); }, ms);
    this.timer.unref();
  }

  private async trigger(reason: string): Promise<void> {
    if (this.running || !this.autoActive()) return;
    await this.sync(reason).catch(() => undefined);
  }

  /* ---------- 状态与设置 ---------- */

  deviceId(): string {
    let id = this.store.get<string>('deviceId');
    if (!id) {
      id = randomBytes(8).toString('hex');
      this.store.set('deviceId', id);
    }
    return id;
  }

  settings(): SyncSettings {
    const saved = this.store.get<Partial<SyncSettings>>('settings') ?? {};
    return { auto: saved.auto ?? true, uploadSource: saved.uploadSource ?? true, deviceName: saved.deviceName || hostname() || '这台电脑', proxy: saved.proxy ?? { mode: 'system' } };
  }

  updateSettings(patch: SyncSettingsPatch): SyncStatus {
    this.store.set('settings', { ...this.settings(), ...patch });
    if (this.autoActive()) { if (!this.timer) this.plan(INTERVAL, 'timer'); } else this.clearTimers();
    return this.status();
  }

  private repoRef(): SyncRepoRef | null {
    return this.store.get<SyncRepoRef>('repo');
  }

  phase(): SyncStatus['phase'] {
    const configured = Boolean(this.repoRef() && this.store.get<string>('keyId'));
    // 已开启的同步丢了令牌：仍是 ready，状态为 needs_auth，重新连接后继续
    if (configured && (this.token || !this.auth)) return 'ready';
    if (this.auth) return 'authorizing';
    if (!this.token) return 'off';
    if (!this.repoRef()) return 'choose_repo';
    return 'needs_key';
  }

  status(): SyncStatus {
    const phase = this.phase();
    const repo = this.repoRef();
    const last = this.store.logs(1)[0];
    const lastOk = this.store.get<string>('lastOkAt');
    return {
      phase,
      state: phase === 'ready' ? (this.running ? 'syncing' : this.state ?? 'idle') : null,
      methods: { device: Boolean(this.config.clientId), token: true },
      auth: this.auth ? { userCode: this.auth.userCode, verificationUri: this.auth.verificationUri, expiresAt: new Date(this.auth.expiresAt).toISOString(), error: this.auth.error } : null,
      account: this.store.get<{ login: string }>('account'),
      repo,
      installUrl: this.store.get<string>('authMethod') === 'device' ? this.gh.installUrl() : null,
      device: { id: this.deviceId(), name: this.settings().deviceName },
      settings: this.settings(),
      lastSyncAt: last?.at ?? null,
      lastOkAt: lastOk,
      nextSyncAt: this.nextAt ? new Date(this.nextAt).toISOString() : null,
      issue: phase === 'ready' ? this.issue : null,
      scopeIssues: phase === 'ready' ? this.scopeIssues : [],
    };
  }

  logs(): SyncLogEntry[] {
    return this.store.logs(50);
  }

  /* ---------- 连接 GitHub ---------- */

  async startDeviceAuth(): Promise<SyncStatus> {
    if (!this.config.clientId) throw new HttpError(400, 'SYNC_NO_APP');
    this.cancelAuth();
    const anonymous = new GitHubClient(this.transport, this.config, () => null);
    const code = await this.wrapNetwork(() => anonymous.startDeviceFlow());
    const flow: AuthFlow = { deviceCode: code.deviceCode, userCode: code.userCode, verificationUri: code.verificationUri, expiresAt: Date.now() + code.expiresIn * 1000, interval: code.interval, error: null, timer: null };
    this.auth = flow;
    const poll = (): void => {
      flow.timer = setTimeout(async () => {
        if (this.auth !== flow) return;
        if (Date.now() > flow.expiresAt) { flow.error = '验证码已过期，请重新开始'; return; }
        try {
          const result = await anonymous.pollDeviceFlow(flow.deviceCode);
          if (this.auth !== flow) return;
          if ('token' in result) {
            await this.acceptToken(result.token, 'device');
            if (this.auth === flow) this.auth = null;
            return;
          }
          if ('error' in result) { flow.error = result.error; return; }
          if (result.slowDown) flow.interval += 5;
        } catch {
          // 网络抖动：继续轮询直到过期
        }
        poll();
      }, flow.interval * 1000);
      flow.timer.unref();
    };
    poll();
    return this.status();
  }

  cancelAuth(): SyncStatus {
    if (this.auth?.timer) clearTimeout(this.auth.timer);
    this.auth = null;
    return this.status();
  }

  async useToken(token: string): Promise<SyncStatus> {
    await this.acceptToken(token.trim(), 'token');
    return this.status();
  }

  private async acceptToken(token: string, method: 'device' | 'token'): Promise<void> {
    const probe = new GitHubClient(this.transport, this.config, () => token);
    let login: string;
    try {
      login = (await probe.user()).login;
    } catch (error) {
      if (error instanceof GitHubError && (error.kind === 'auth' || error.kind === 'access')) throw new HttpError(400, 'SYNC_AUTH', '这个令牌无效或已过期');
      throw this.toHttp(error);
    }
    const previous = this.store.get<{ login: string }>('account');
    await this.secrets.set(SECRET_TOKEN, token);
    this.token = token;
    this.store.set('account', { login });
    this.store.set('authMethod', method);
    // 换了账号：之前选的仓库不再适用
    if (previous && previous.login !== login) this.forgetRepo();
    if (this.state === 'needs_auth') {
      this.state = 'idle';
      this.issue = null;
      if (this.phase() === 'ready') void this.trigger('reconnect');
    }
    diag('sync.auth', { count: method === 'device' ? 1 : 0 });
  }

  private forgetRepo(): void {
    this.store.set('repo', null);
    this.store.set('keyId', null);
    this.db().transaction(() => {
      this.db().prepare('DELETE FROM sync_scope').run();
      this.db().prepare('DELETE FROM sync_book').run();
    })();
    this.dek = null;
    void this.secrets.delete(SECRET_DEK);
  }

  private db() {
    return this.ctx.repos.db;
  }

  private requireToken(): void {
    if (!this.token) throw step('请先连接 GitHub');
  }
  /* ---------- 仓库 ---------- */

  async listRepos(): Promise<SyncRepoList> {
    this.requireToken();
    const repos = await this.wrapNetwork(() => this.gh.listRepos());
    const names = new Set(repos.map((repo) => repo.fullName.split('/')[1]));
    let suggestedName = 'inkframe-sync';
    for (let n = 2; names.has(suggestedName); n += 1) suggestedName = `inkframe-sync-${n}`;
    return { repos: repos.map((repo) => ({ fullName: repo.fullName, private: repo.private, writable: repo.writable, updatedAt: repo.updatedAt })), suggestedName };
  }

  async createRepo(name: string): Promise<SyncSelectRepoResponse> {
    this.requireToken();
    const repo = await this.wrapNetwork(() => this.gh.createRepo(name));
    return this.selectRepo(repo.fullName);
  }

  backToRepos(): SyncStatus {
    if (this.phase() !== 'needs_key') throw step('当前不在同步口令设置步骤');
    this.store.set('repo', null);
    return this.status();
  }

  async selectRepo(fullName: string): Promise<SyncSelectRepoResponse> {
    this.requireToken();
    const info = await this.wrapNetwork(() => this.gh.repo(fullName));
    if (!info.private) throw new HttpError(400, 'SYNC_REPO_PUBLIC');
    if (!info.writable) throw new HttpError(400, 'SYNC_REPO_ACCESS', '对这个仓库没有写入权限');
    const ref: SyncRepoRef = { fullName: info.fullName, private: true, branch: info.defaultBranch, url: info.url };
    // 读取成功后才保存选择，权限不足或网络失败时留在仓库页。
    const view = await this.wrapNetwork(() => new Remote(this.gh, ref, null).view());
    if (this.repoRef()?.fullName !== ref.fullName) this.forgetRepo();
    else { this.store.set('keyId', null); this.dek = null; }
    this.store.set('repo', ref);
    return { repo: ref, hasData: view.files.has(PATHS.key) };
  }

  private remote(dek: Buffer | null = this.dek): Remote {
    const repo = this.repoRef();
    if (!repo) throw step('请先选择同步仓库');
    return new Remote(this.gh, repo, dek);
  }

  /** 空仓库没法用 Git Data API：先写一个 README 初始化 */
  private async initializedView(remote: Remote): Promise<RemoteView> {
    let view = await remote.view();
    if (!view.head) {
      await this.gh.initEmpty(remote.repo.fullName, remote.repo.branch, README);
      view = await remote.view();
    }
    return view;
  }

  /* ---------- 口令与密钥 ---------- */

  /** 新仓库：设置口令，生成数据密钥与恢复码，写入 inkframe-sync.json */
  async setup(passphrase: string): Promise<{ recoveryCode: string }> {
    this.requireToken();
    if (this.phase() !== 'needs_key') throw step('现在不能设置同步口令');
    const remote = this.remote(null);
    const view = await this.wrapNetwork(() => this.initializedView(remote));
    if (view.files.has(PATHS.key)) throw step('这个仓库里已有墨构数据，请输入同步口令或恢复码');
    const dek = randomKey();
    const recovery = newRecoveryCode();
    const keyFile = await buildKeyFile(dek, passphrase, recovery.bytes, knownSchemaVersion(), this.scrypt);
    const files: Record<string, Buffer> = { [PATHS.key]: Buffer.from(JSON.stringify(keyFile, null, 2)) };
    if (!view.files.has(PATHS.readme)) files[PATHS.readme] = Buffer.from(README);
    await this.wrapNetwork(() => remote.commit(view, files, `sync: setup ${this.deviceId().slice(0, 6)}`));
    await this.saveKey(dek);
    return { recoveryCode: recovery.code };
  }

  /** 已有仓库：口令或恢复码解开数据密钥 */
  async unlock(input: SyncUnlockRequest): Promise<SyncStatus> {
    this.requireToken();
    const phase = this.phase();
    if (phase !== 'needs_key' && !(phase === 'ready' && this.state === 'needs_passphrase')) throw step('现在不需要输入同步口令');
    const remote = this.remote(null);
    const view = await this.wrapNetwork(() => remote.view());
    const keyFile = await this.wrapNetwork(() => remote.keyFile(view));
    if (!keyFile) throw step('这个仓库里还没有墨构数据，请设置新的同步口令');
    checkVersionHttp(keyFile);
    let dek: Buffer;
    try {
      dek = 'passphrase' in input ? await unlockWithPassphrase(keyFile, input.passphrase) : unlockWithRecovery(keyFile, input.recoveryCode);
    } catch (error) {
      if (error instanceof SyncCryptoError) throw new HttpError(400, 'SYNC_BAD_PASSPHRASE');
      throw error;
    }
    await this.saveKey(dek);
    return this.status();
  }

  private async saveKey(dek: Buffer): Promise<void> {
    await this.secrets.set(SECRET_DEK, dek.toString('base64'));
    this.dek = dek;
    this.store.set('keyId', keyId(dek));
    this.state = 'idle';
    this.issue = null;
    this.failures = 0;
    // 开启后立即同步一次（自动同步关着也同步这一次）
    setTimeout(() => { void this.sync('setup').catch(() => undefined); }, 0).unref();
  }

  async changePassphrase(input: SyncPassphraseRequest): Promise<{ recoveryCode: string | null }> {
    return this.exclusive(async () => {
      const { remote, view, keyFile } = await this.unlockedRemote();
      if (!input.rotate) {
        const next = await rewrapPassphrase(keyFile, remote.dek!, input.passphrase, this.scrypt);
        await this.wrapNetwork(() => remote.commit(view, { [PATHS.key]: Buffer.from(JSON.stringify(next, null, 2)) }, `sync: passphrase ${this.deviceId().slice(0, 6)}`));
        return { recoveryCode: null };
      }
      // 换新数据密钥：重新加密全部云端文件，其他设备要输入新口令
      const dek = randomKey();
      const recovery = newRecoveryCode();
      const next = await buildKeyFile(dek, input.passphrase, recovery.bytes, knownSchemaVersion(), this.scrypt);
      const files: Record<string, Buffer> = { [PATHS.key]: Buffer.from(JSON.stringify(next, null, 2)) };
      for (const [path, sha] of view.files) {
        if (!path.endsWith('.enc')) continue;
        const raw = await this.wrapNetwork(() => remote.raw(sha));
        try {
          files[path] = encryptFile(dek, path, decryptFile(remote.dek!, path, raw));
        } catch {
          // 本来就解不开的文件原样留着，换密钥后它仍然解不开，界面会指出是哪个范围
        }
      }
      await this.wrapNetwork(() => remote.commit(view, files, `sync: rotate ${this.deviceId().slice(0, 6)}`));
      await this.secrets.set(SECRET_DEK, dek.toString('base64'));
      this.dek = dek;
      this.store.set('keyId', keyId(dek));
      return { recoveryCode: recovery.code };
    });
  }

  async regenerateRecoveryCode(): Promise<{ recoveryCode: string }> {
    return this.exclusive(async () => {
      const { remote, view, keyFile } = await this.unlockedRemote();
      const recovery = newRecoveryCode();
      const next = rewrapRecovery(keyFile, remote.dek!, recovery.bytes);
      await this.wrapNetwork(() => remote.commit(view, { [PATHS.key]: Buffer.from(JSON.stringify(next, null, 2)) }, `sync: recovery ${this.deviceId().slice(0, 6)}`));
      return { recoveryCode: formatRecoveryCode(recovery.bytes) };
    });
  }

  private async unlockedRemote(): Promise<{ remote: Remote; view: RemoteView; keyFile: KeyFile }> {
    this.requireToken();
    if (this.phase() !== 'ready' || !this.dek) throw step('请先开启同步');
    const remote = this.remote();
    const view = await this.wrapNetwork(() => remote.view());
    const keyFile = await this.wrapNetwork(() => remote.keyFile(view));
    if (!keyFile) throw new HttpError(409, 'SYNC_DECRYPT', '仓库里没有 inkframe-sync.json');
    if (keyFile.keyId !== keyId(this.dek)) throw new HttpError(409, 'SYNC_KEY_CHANGED');
    return { remote, view, keyFile };
  }

  /** 断开同步：本机数据全部保留；令牌与密钥删除 */
  async disconnect(): Promise<SyncStatus> {
    await this.running?.catch(() => undefined);
    this.clearTimers();
    this.cancelAuth();
    await this.secrets.delete(SECRET_TOKEN);
    await this.secrets.delete(SECRET_DEK);
    this.token = null;
    this.dek = null;
    this.state = null;
    this.issue = null;
    this.scopeIssues = [];
    this.store.clear();
    return this.status();
  }

  /** 忘记口令且丢了恢复码：清空云端，用本机数据和新口令重新开始 */
  async resetRemote(confirm: string, passphrase: string): Promise<{ recoveryCode: string }> {
    return this.exclusive(async () => {
      this.requireToken();
      const repo = this.repoRef();
      if (!repo) throw step('请先选择同步仓库');
      if (confirm.trim() !== repo.fullName) throw new HttpError(400, 'BAD_REQUEST', `请输入仓库全名 ${repo.fullName} 确认`);
      const remote = this.remote(null);
      const view = await this.wrapNetwork(() => this.initializedView(remote));
      const dek = randomKey();
      const recovery = newRecoveryCode();
      const keyFile = await buildKeyFile(dek, passphrase, recovery.bytes, knownSchemaVersion(), this.scrypt);
      await this.wrapNetwork(() => remote.commit(view, { [PATHS.readme]: Buffer.from(README), [PATHS.key]: Buffer.from(JSON.stringify(keyFile, null, 2)) }, `sync: reset ${this.deviceId().slice(0, 6)}`, true));
      this.db().transaction(() => {
        this.db().prepare('DELETE FROM sync_scope').run();
        this.db().prepare('DELETE FROM sync_book').run();
        this.store.set('pendingDeletes', null);
      })();
      await this.saveKey(dek);
      return { recoveryCode: recovery.code };
    });
  }

  /* ---------- 一轮同步 ---------- */

  /** 立即同步：正在同步时等它结束再来一轮 */
  async syncNow(): Promise<SyncLogEntry> {
    if (this.phase() !== 'ready') throw new HttpError(409, 'SYNC_NOT_CONNECTED');
    await this.running?.catch(() => undefined);
    return this.sync('manual');
  }

  private sync(reason: string): Promise<SyncLogEntry> {
    if (this.running) return this.running;
    const run = this.runOnce(reason).finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }

  /** 与同步互斥的操作（改口令、重置云端）：等当前一轮结束，期间不开始新的一轮 */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.running?.catch(() => undefined);
    let release!: () => void;
    const gate = new Promise<SyncLogEntry>((resolve) => { release = () => resolve(this.store.logs(1)[0] ?? emptyLog()); });
    this.running = gate;
    try {
      return await fn();
    } finally {
      release();
      if (this.running === gate) this.running = null;
    }
  }

  private async runOnce(reason: string): Promise<SyncLogEntry> {
    const started = performance.now();
    const at = new Date().toISOString();
    const repo = this.repoRef();
    let entry: Omit<SyncLogEntry, 'id'>;
    try {
      if (!this.token) throw new SyncHalt('needs_auth', 'SYNC_AUTH', 'GitHub 授权已失效，请重新连接');
      if (!repo || !this.dek) throw new SyncHalt('needs_passphrase', 'SYNC_KEY_CHANGED', '请输入同步口令');
      const info = await this.gh.repo(repo.fullName);
      if (!info.private) throw new SyncHalt('error', 'SYNC_REPO_PUBLIC', `仓库 ${repo.fullName} 变成了公开仓库，同步已停止。请在 GitHub 上把它改回私有`);
      if (info.defaultBranch !== repo.branch) this.store.set('repo', { ...repo, branch: info.defaultBranch });
      const settings = this.settings();
      const result = await runRound({
        ctx: this.ctx, store: this.store, remote: this.remote(), deviceId: this.deviceId(), deviceName: settings.deviceName,
        uploadSource: settings.uploadSource, backupPaths: this.backupPaths, forceLocal: this.forceLocal,
      });
      this.state = 'idle';
      this.issue = null;
      this.scopeIssues = result.issues;
      this.failures = 0;
      this.store.set('lastOkAt', at);
      const notes = [result.skipped > 0 ? `${result.skipped} 个范围正在分析或生成反馈，本轮跳过` : '', ...result.issues.map((issue) => issue.message)].filter(Boolean);
      entry = { at, ok: true, reason, ms: Math.round(performance.now() - started), pushed: result.pushed, pulled: result.pulled, conflicts: result.conflicts, code: null, message: notes.join('；') || null };
      diag('sync.round', { ms: entry.ms, count: result.files });
    } catch (error) {
      const issue = this.classify(error);
      this.state = issue.state;
      this.issue = { code: issue.code, message: issue.message, scope: null };
      entry = { at, ok: false, reason, ms: Math.round(performance.now() - started), pushed: 0, pulled: 0, conflicts: 0, code: issue.code, message: issue.message };
      diag(`sync.round:${issue.code}`, { ms: entry.ms });
      if (issue.state === 'offline') {
        const delay = issue.retryAt ? Math.max(30_000, issue.retryAt - Date.now()) : BACKOFF[Math.min(this.failures, BACKOFF.length - 1)]!;
        this.failures += 1;
        const logged = this.store.log(entry);
        this.plan(delay, 'retry');
        return logged;
      }
    }
    const logged = this.store.log(entry);
    if (this.autoActive()) this.plan(INTERVAL, 'timer');
    return logged;
  }

  private classify(error: unknown): { state: SyncState; code: SyncLogEntry['code'] & string; message: string; retryAt?: number } {
    if (error instanceof SyncHalt) return { state: error.state, code: error.code, message: error.message };
    if (error instanceof NetworkError) return { state: 'offline', code: 'SYNC_OFFLINE', message: `连不上 GitHub（${error.message}），稍后自动重试` };
    if (error instanceof GitHubError) {
      if (error.kind === 'auth') return { state: 'needs_auth', code: 'SYNC_AUTH', message: 'GitHub 授权已失效，请重新连接' };
      if (error.kind === 'access') return { state: 'needs_auth', code: 'SYNC_REPO_ACCESS', message: '无法访问同步仓库：检查授权，或重新选择仓库' };
      if (error.kind === 'rate') return { state: 'offline', code: 'SYNC_OFFLINE', message: 'GitHub 请求次数达到上限，等限额重置后自动重试', ...(error.resetAt ? { retryAt: error.resetAt } : {}) };
      if (error.kind === 'server' || error.kind === 'conflict') return { state: 'offline', code: 'SYNC_OFFLINE', message: `GitHub 暂时不可用（${error.status}），稍后自动重试` };
      return { state: 'error', code: 'SYNC_GITHUB', message: `GitHub 返回了错误：${error.message}` };
    }
    console.error('[inkframe] sync failed', error);
    return { state: 'error', code: 'INTERNAL', message: '同步时发生内部错误，本机数据没有受影响' };
  }

  /** 接口里直接调 GitHub 的操作：把网络与 GitHub 错误换成 HTTP 错误 */
  private async wrapNetwork<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw this.toHttp(error);
    }
  }

  private toHttp(error: unknown): unknown {
    if (error instanceof HttpError) return error;
    if (error instanceof SyncHalt) return new HttpError(409, error.code, error.message);
    if (error instanceof NetworkError) return new HttpError(503, 'SYNC_OFFLINE', `连不上 GitHub（${error.message}）`);
    if (error instanceof GitHubError) {
      if (error.kind === 'auth') return new HttpError(401, 'SYNC_AUTH');
      if (error.kind === 'access') return new HttpError(403, 'SYNC_REPO_ACCESS');
      if (error.kind === 'rate' || error.kind === 'server') return new HttpError(503, 'SYNC_OFFLINE', 'GitHub 暂时不可用，稍后再试');
      if (error.kind === 'conflict') return new HttpError(409, 'SYNC_BUSY', '云端刚被其他设备更新，请再试一次');
      return new HttpError(502, 'SYNC_GITHUB', `GitHub 返回了错误：${error.message}`);
    }
    return error;
  }

  /* ---------- 云端的书 ---------- */

  private async manifest(remote: Remote, view: RemoteView): Promise<Manifest> {
    const sha = view.files.get(PATHS.manifest);
    if (!sha) return emptyManifest();
    try {
      return await remote.doc<Manifest>(PATHS.manifest, sha);
    } catch (error) {
      if (error instanceof SyncCryptoError) throw new HttpError(409, 'SYNC_DECRYPT', '云端书目无法解密');
      throw error;
    }
  }

  async books(): Promise<SyncBook[]> {
    const { remote, view } = await this.unlockedRemote();
    const manifest = await this.wrapNetwork(() => this.manifest(remote, view));
    const local = this.db().prepare('SELECT id, title, char_count AS chars FROM book ORDER BY imported_at').all() as Array<{ id: string; title: string; chars: number }>;
    const localById = new Map(local.map((book) => [book.id, book]));
    const rows = this.store.books();
    const out: SyncBook[] = [];
    const seen = new Set<string>();
    for (const [key, entry] of Object.entries(manifest.books)) {
      const row = rows.find((item) => item.syncKey === key);
      const localBook = row?.bookId ? localById.get(row.bookId) : undefined;
      if (localBook) seen.add(localBook.id);
      const state: SyncBook['state'] = entry.deleted ? 'deleted' : row?.conflict ? 'conflict' : row?.excluded ? 'excluded' : localBook ? 'synced' : !entry.hasSource ? 'missing_source' : 'remote_only';
      if (state === 'deleted' && !localBook) continue;
      out.push({ key, title: localBook?.title ?? entry.title, chars: entry.chars, hasSource: entry.hasSource, state, localBookId: localBook?.id ?? null });
    }
    for (const book of local) {
      if (seen.has(book.id)) continue;
      const row = rows.find((item) => item.bookId === book.id);
      out.push({ key: row?.syncKey ?? null, title: book.title, chars: book.chars, hasSource: false, state: row?.excluded ? 'excluded' : 'local_only', localBookId: book.id });
    }
    return out;
  }

  /** 下载到本机：取消「只从这台电脑删除」，下一轮下载 */
  async downloadBook(key: string): Promise<SyncLogEntry> {
    const row = this.store.book(key);
    if (row?.bookId) throw new HttpError(409, 'BAD_REQUEST', '这本书已经在本机');
    if (row) this.store.dropBook(key);
    return this.syncNow();
  }

  async resolveBook(key: string, keep: 'local' | 'remote'): Promise<SyncLogEntry> {
    const row = this.store.book(key);
    if (!row?.conflict || !row.bookId) throw new HttpError(409, 'BAD_REQUEST', '这本书没有需要选择的冲突');
    if (keep === 'local') {
      this.store.putBook({ ...row, conflict: null });
      this.store.dropScope(`book:${key}`);
      this.forceLocal.add(key);
      return this.syncNow();
    }
    const { remote, view } = await this.unlockedRemote();
    const manifest = await this.wrapNetwork(() => this.manifest(remote, view));
    if (!manifest.books[key]?.hasSource || !view.files.has(PATHS.source(key))) throw new HttpError(409, 'BAD_REQUEST', '云端没有这本书的原文，只能以本机为准');
    createBackupSync(this.db(), this.backupPaths, 'pre-sync');
    removeBook(this.ctx, row.bookId);
    this.store.dropBook(key);
    this.store.dropScope(`book:${key}`);
    return this.syncNow();
  }

  /** 从云端删除：其他设备下次同步时删除；本机如果还有这本书，保留它但不再同步 */
  async deleteRemoteBook(key: string): Promise<SyncLogEntry> {
    if (this.phase() !== 'ready') throw new HttpError(409, 'SYNC_NOT_CONNECTED');
    const row = this.store.book(key);
    if (row?.bookId) this.store.putBook({ ...row, excluded: true, conflict: null });
    this.addPendingDelete(key);
    return this.syncNow();
  }

  /** 从所有设备删除：本机删除，云端写删除标记 */
  removeEverywhere(bookId: string): { ok: true } {
    const row = this.store.books().find((item) => item.bookId === bookId);
    removeBook(this.ctx, bookId);
    if (row && this.phase() === 'ready') {
      this.addPendingDelete(row.syncKey);
      this.touch();
    }
    return { ok: true };
  }

  private addPendingDelete(key: string): void {
    const pending = new Set(this.store.get<string[]>('pendingDeletes') ?? []);
    pending.add(key);
    this.store.set('pendingDeletes', [...pending]);
  }

  /* ---------- 设备 ---------- */

  async devices(): Promise<SyncDevice[]> {
    const { remote, view } = await this.unlockedRemote();
    const out: SyncDevice[] = [];
    for (const [path, sha] of view.files) {
      const match = /^devices\/([0-9a-f]+)\.enc$/.exec(path);
      if (!match) continue;
      try {
        const doc = await this.wrapNetwork(() => remote.doc<DeviceDoc>(path, sha));
        out.push({ id: doc.id, name: doc.name, os: doc.os, appVersion: doc.appVersion, lastSyncAt: doc.lastSyncAt, current: doc.id === this.deviceId() });
      } catch (error) {
        if (!(error instanceof SyncCryptoError)) throw error;
      }
    }
    return out.sort((a, b) => Number(b.current) - Number(a.current) || (b.lastSyncAt ?? '').localeCompare(a.lastSyncAt ?? ''));
  }

  async removeDevice(id: string): Promise<{ ok: true }> {
    if (id === this.deviceId()) throw new HttpError(400, 'BAD_REQUEST', '不能移除这台设备自己；要停止同步请用「断开同步」');
    return this.exclusive(async () => {
      const { remote, view } = await this.unlockedRemote();
      if (!view.files.has(PATHS.device(id))) throw new HttpError(404, 'NOT_FOUND', '没有这台设备的记录');
      await this.wrapNetwork(() => remote.commit(view, { [PATHS.device(id)]: null }, `sync: remove device ${id.slice(0, 6)}`));
      return { ok: true as const };
    });
  }
}

const emptyLog = (): SyncLogEntry => ({ id: 0, at: new Date().toISOString(), ok: true, reason: 'exclusive', ms: 0, pushed: 0, pulled: 0, conflicts: 0, code: null, message: null });

function checkVersionHttp(doc: { format?: number; schema?: number }): void {
  try {
    checkVersion(doc, '云端数据');
  } catch (error) {
    if (error instanceof SyncHalt) throw new HttpError(409, 'SYNC_UPGRADE', error.message);
    throw error;
  }
}
