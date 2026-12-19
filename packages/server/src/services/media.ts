import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';
import { transaction, type Repos } from '@inkframe/db';
import { MediaProfileSchema, workItems, type GenerateMedia, type MediaFrame, type MediaProfile, type SaveMediaProfile } from '@inkframe/shared';
import { badRequest, HttpError } from '../http';
import { decryptApiKey, deleteApiKeyConfirmed, encryptApiKey } from '../secrets';
import { callMediaTool } from '../providers/media/mcp';
import { imageModel, videoModel } from '../providers/media/models';
import type { Frame, MediaInput } from '../providers/media/input';
import { mediaMime } from '../providers/media/transport';
import { currentTopic } from './topics';
import { staleReflection } from './reflections';

// settings 不进入工作区分享、同步或备份。凭证引用只在本地服务内使用。
const profilesSchema = z.array(z.object({
  profile:MediaProfileSchema, secret:z.string().uuid().optional(),
}));
function profiles(repos: Repos) {
  return profilesSchema.parse(JSON.parse(repos.settings.getAll().mediaProfiles ?? '[]'));
}
// 桌面各工作区共用安全存储目录。复制工作区后，副本不能读写或删除原件的凭证。
function secretId(repos: Repos, id: string) {
  const scope = createHash('sha256').update(resolve(repos.db.name)).digest('hex');
  return 'wildlit-media-' + scope + '-' + id;
}
const keyFailure = () => badRequest('无法使用本机安全存储，请检查系统授权后重新填写密钥。');

// 先登记新密钥的随机引用，再发起 IPC。提交配置的同一事务中撤下新引用、登记被替换的旧引用。
// 进程中断或桌面暂时无法删除时，下次启动或编辑服务都会重试。这里只保存 UUID。
const cleanupSchema = z.array(z.string().uuid());
const inFlight = new Set<string>();
function pendingKeys(repos: Repos) {
  return new Set(cleanupSchema.parse(JSON.parse(repos.settings.getAll().mediaKeyCleanup ?? '[]')));
}
function updatePending(repos: Repos, add?: string, remove?: string) {
  if (!add && !remove) return;
  const pending = pendingKeys(repos);
  if (add) pending.add(add);
  if (remove) pending.delete(remove);
  repos.settings.putMany({ mediaKeyCleanup:JSON.stringify([...pending]) });
}

export async function retryMediaKeyCleanup(repos: Repos) {
  try {
    const pending = pendingKeys(repos);
    if (!pending.size) return;
    const referenced = new Set(profiles(repos).map(row => row.secret));
    await Promise.all([...pending].map(async id => {
      const key = secretId(repos,id);
      if (referenced.has(id) || inFlight.has(key)) return;
      inFlight.add(key);
      try {
        await deleteApiKeyConfirmed(key);
        transaction(repos.db,() => updatePending(repos,undefined,id));
      } catch {
        // 清理失败时保留记录，不把已经提交的配置报告为保存失败。
      } finally { inFlight.delete(key); }
    }));
  } catch {
    // 工作区已关闭或清理记录不可读时不猜测要删除的文件。
  }
}

export function mediaProfiles(repos: Repos) {
  return profiles(repos).map(row => row.profile);
}

export async function saveMediaProfile(repos: Repos, input: SaveMediaProfile) {
  const { apiKey,...fields } = input;
  const { id,revision } = fields;
  const previous = profiles(repos).find(row => row.profile.id === id);
  if ((previous?.profile.revision ?? 0) !== revision) throw staleReflection();
  if (previous?.secret && apiKey === undefined && previous.profile.endpoint !== fields.endpoint) {
    throw badRequest('地址已变化，请重新输入密钥，或清除原密钥再保存。');
  }
  // 独立写入新凭证，再检查版本并提交引用。并发覆盖或数据库出错时原凭证仍然有效。
  const secret = apiKey ? randomUUID() : apiKey === undefined ? previous?.secret : undefined;
  const profile = MediaProfileSchema.parse({ ...fields, revision:revision + 1, hasKey:!!secret });
  const staged = secret && apiKey ? secretId(repos,secret) : undefined;
  try {
    if (staged && apiKey) {
      transaction(repos.db,() => updatePending(repos,secret));
      inFlight.add(staged);
      try { await encryptApiKey(staged,apiKey); }
      catch { throw keyFailure(); }
    }
    transaction(repos.db,() => {
      const rows = profiles(repos);
      const at = rows.findIndex(row => row.profile.id === id);
      if ((rows[at]?.profile.revision ?? 0) !== revision || rows[at]?.secret !== previous?.secret) throw staleReflection();
      rows.splice(at < 0 ? rows.length : at,at < 0 ? 0 : 1,{ profile,secret });
      repos.settings.putMany({ mediaProfiles:JSON.stringify(rows) });
      if (secret !== previous?.secret) updatePending(repos,previous?.secret,secret);
    });
  } finally {
    if (staged) inFlight.delete(staged);
    await retryMediaKeyCleanup(repos);
  }
  return profile;
}

export async function deleteMediaProfile(repos: Repos, id: string, revision: number) {
  transaction(repos.db,() => {
    const rows = profiles(repos);
    const current = rows.find(row => row.profile.id === id);
    if (current?.profile.revision !== revision) throw staleReflection();
    repos.settings.putMany({ mediaProfiles:JSON.stringify(rows.filter(row => row !== current)) });
    updatePending(repos,current.secret);
  });
  await retryMediaKeyCleanup(repos);
  return { ok:true };
}

function validateOptions(profile: MediaProfile, request: GenerateMedia) {
  const { protocol,kind } = profile;
  if (kind === 'image' && (request.seconds || request.last)) throw badRequest('图片仅支持一张参考图。');
  if (protocol === 'mcp') {
    if ((request.first && !profile.firstKey) || (request.last && !profile.lastKey) ||
        (request.seconds && !profile.secondsKey) || (request.size && !profile.sizeKey)) {
      throw badRequest('请在 MCP 服务中填好要发送的参数名。');
    }
  } else if (protocol === 'ark') {
    if (request.last && !request.first) throw badRequest('请同时选择首帧和尾帧。');
    if (request.size?.includes('x')) throw badRequest('方舟视频请使用 16:9 等宽高比。');
  } else if (request.last || request.size?.includes(':')) {
    throw badRequest('该协议仅支持像素尺寸和一张参考图。');
  }
}

function frame(repos: Repos, id: string, src?: MediaFrame): Frame | undefined {
  if (!src) return;
  if ('referenceId' in src) {
    const ref = repos.studioReferences.atRevision(id,src.referenceId,src.revision);
    if (!ref?.image) throw staleReflection();
    return { bytes:Buffer.from(ref.image.split(',')[1]!,'base64'),mime:'image/webp' };
  }
  const item = repos.media.get(id,src.assetId);
  if (item?.asset.kind !== 'image') throw staleReflection();
  return { bytes:item.payload,mime:item.asset.mime };
}

export async function generateMedia(repos: Repos, topicId: string, request: GenerateMedia, cancel: AbortSignal) {
  const signal = AbortSignal.any([cancel,AbortSignal.timeout(15 * 60 * 1000)]);
  const {branch,fromIdeas,...params} = request;
  let originals: string | undefined;
  function verify() {
    signal.throwIfAborted();
    const topic = currentTopic(repos,topicId);
    if (branch && !topic.branches.includes(branch)) throw staleReflection();
    if (fromIdeas?.length) {
      const available = new Map(workItems(topic,branch ?? '').filter(i => !i.check).map(i => [i.id,i]));
      if (fromIdeas.some(id => !available.has(id))) throw staleReflection();
      const picked = JSON.stringify(fromIdeas.map(id => available.get(id)));
      if (originals !== undefined && originals !== picked) throw staleReflection();
      originals = picked;
    }
    const row = profiles(repos).find(row => row.profile.id === request.profileId);
    if (!row || row.profile.revision !== request.revision) throw staleReflection();
    return row;
  }
  function frames() {
    verify();
    return { first:frame(repos,topicId,request.first),last:frame(repos,topicId,request.last) };
  }

  const { profile,secret } = verify();
  validateOptions(profile,request);
  const auth: Record<string,string> = {};
  if (secret) {
    const key = await decryptApiKey(secretId(repos,secret)).catch(() => { throw keyFailure(); });
    if (!key) throw keyFailure();
    auth.Authorization = 'Bearer ' + key;
  }
  const { kind,name,model,tool } = profile;
  const input: MediaInput = { profile,auth,request:params,signal,frames };
  const run = profile.protocol === 'mcp' ? callMediaTool : kind === 'image' ? imageModel : videoModel;
  let bytes;
  try {
    if (profile.protocol === 'mcp') frames(); // 不为无效、越界或已过期的附件建立会话。
    bytes = await run(input);
    frames();
  } catch (error) {
    if (signal.aborted) throw badRequest('已停止等待。服务端可能仍在生成，请先到服务端核对，避免重复计费。');
    if (error instanceof HttpError) throw error;
    // 不向诊断、用户或前端透传可能带密钥、签名地址或提示词的上游异常。
    throw badRequest('未能取得生成结果。请检查服务和网络，确认是否已计费后再试。');
  }
  const mime = mediaMime(bytes,kind);
  return repos.media.add({
    ...request,id:randomUUID(),topicId,kind,name,model,tool,createdAt:new Date().toISOString(),mime,bytes:bytes.length,
  },bytes);
}
