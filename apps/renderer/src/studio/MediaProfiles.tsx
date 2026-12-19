import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SaveMediaProfileSchema, type MediaKind, type MediaProfile, type SaveMediaProfile } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { Icon } from '../workbench/Icon';
import { useMediaJobs } from './mediaSession';

export const mediaName = { image:'图像', video:'视频' };
const queryKey = ['media-profiles'];
export const useMediaProfiles = () => useQuery({ queryKey, queryFn:api.mediaProfiles, staleTime:0, retry:false });

export function protocolName(profile: Pick<MediaProfile,'protocol'|'kind'>) {
  if (profile.protocol === 'ark') return '火山方舟';
  if (profile.protocol === 'mcp') return 'MCP';
  return profile.kind === 'video' ? '兼容 /videos' : 'OpenAI 兼容';
}

function blank(kind: MediaKind): SaveMediaProfile {
  return { kind, name:'', model:'', tool:'', endpoint:'', protocol:kind === 'image' ? 'openai' : 'mcp',
    id:crypto.randomUUID(), revision:0, promptKey:'prompt', firstKey:'first_frame', lastKey:'last_frame' };
}

const fieldNames: Record<string,string> = {
  name:'名称', tool:'工具名', model:'模型 ID', firstKey:'参考图或首帧', lastKey:'尾帧',
  promptKey:'提示词', sizeKey:'尺寸', secondsKey:'时长', modelKey:'模型参数',
};
const arkEndpoint = 'https://ark.cn-beijing.volces.com/api/v3';

export function MediaSettingsButton({ children, className }: { children:ReactNode; className?:string }) {
  const [opened, open] = useState(false);
  return <>
    <button type="button" className={className} aria-haspopup="dialog" onClick={() => open(true)}>{children}</button>
    {opened && <MediaProfiles kind="image" close={() => open(false)} />}
  </>;
}

export function MediaProfiles({ kind, choose, close }: { kind:MediaKind; choose?:(profile:MediaProfile) => void; close:() => void }) {
  const profiles = useMediaProfiles();
  const jobs = useMediaJobs();
  const pending = new Set(Object.values(jobs).map(job => job.pending?.profileId));
  const [item, setItem] = useState<SaveMediaProfile>();
  const [removing, remove] = useState<MediaProfile>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const [clearKey, clear] = useState(false);
  const [dirty, edited] = useState(false);
  const [discard, confirm] = useState(false);
  const current = profiles.data?.find(row => row.id === item?.id);
  const video = item?.kind === 'video';
  const mcp = item?.protocol === 'mcp';
  function open(next?: SaveMediaProfile) {
    setItem(next);
    remove(undefined);
    clear(false);
    edited(false);
    confirm(false);
    fail('');
  }
  function back() {
    if (busy) return;
    if (discard) confirm(false);
    else if (dirty) confirm(true);
    else if (item || removing) open();
    else close();
  }
  function update(changes:Partial<SaveMediaProfile>) {
    if (!item) return;
    edited(true);
    if (changes.endpoint !== undefined && changes.endpoint !== item.endpoint && keyInput.current?.value) {
      keyInput.current.value = '';
      fail('服务地址已改变，请重新输入密钥。');
    } else fail('');
    setItem({ ...item,...changes });
  }
  async function save() {
    if (!item || busy) return;
    const key = keyInput.current?.value.trim();
    if (current?.hasKey && !key && !clearKey && item.endpoint.trim() !== current.endpoint) {
      fail('服务地址已改变。请重新输入密钥，或勾选清除原密钥。');
      return;
    }
    const input = SaveMediaProfileSchema.safeParse({
      ...item, apiKey:clearKey ? null : key || undefined, tool:mcp ? item.tool : '',
      promptKey:mcp ? item.promptKey : 'prompt', modelKey:mcp && item.model.trim() ? item.modelKey || undefined : undefined,
      firstKey:mcp ? item.firstKey || undefined : undefined, lastKey:mcp && video ? item.lastKey || undefined : undefined,
      sizeKey:mcp ? item.sizeKey || undefined : undefined, secondsKey:mcp && video ? item.secondsKey || undefined : undefined,
    });
    if (!input.success) {
      const field = String(input.error.issues[0]?.path[0]);
      if (field === 'endpoint') fail('请填写 HTTPS 服务地址。本机可用 HTTP，地址中不能包含账号、密码、查询参数或片段。');
      else if (field === 'apiKey') fail('密钥格式无效。请检查是否包含空格或换行。');
      else if (fieldNames[field]) fail('请检查「' + fieldNames[field] + '」格式。工具名和参数名可使用英文字母、数字、下划线、点和连字符。');
      else fail(mcp ? '请填写 MCP 工具名，并确保各参数名称互不重复。' : '请填写模型 ID。');
      return;
    }
    wait(true);
    fail('');
    try {
      const saved = await api.saveMediaProfile(input.data);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MediaProfile[]>(queryKey, old => [saved,...(old ?? []).filter(row => row.id !== saved.id)]);
      choose?.(saved);
      close();
    } catch (e) {
      fail(e instanceof Error ? e.message : '服务保存失败，请重试。');
    } finally { wait(false); }
  }
  async function erase() {
    if (!removing || busy) return;
    wait(true);
    fail('');
    try {
      await api.deleteMediaProfile(removing);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MediaProfile[]>(queryKey, old => (old ?? []).filter(row => row.id !== removing.id));
      open();
    } catch (e) {
      fail(e instanceof Error ? e.message : '删除失败，请重试。');
    } finally { wait(false); }
  }
  function parameter(key:'promptKey'|'modelKey'|'sizeKey'|'firstKey'|'lastKey'|'secondsKey', label:string, example:string) {
    return <label className="form-field"><span>{label}</span>
      <input className="input" maxLength={80} value={item?.[key] ?? ''} placeholder={example} onChange={e => update({[key]:e.target.value})} />
    </label>;
  }
  const title = item ? item.revision ? '编辑影像服务' : '添加影像服务' : removing ? '删除影像服务？' : '影像服务';
  return <Modal title={title} width={620} initialFocus={discard ? '#ms-keep' : item ? '#ms-name' : removing || !profiles.data ? '#ms-cancel' : '#ms-add'} onClose={back}>
    <div className="modal-body ms-dialog">
      {item ? <fieldset className="ms-editor" disabled={busy || discard} onChange={() => edited(true)}>
        <div className="ms-pair">
          <label className="form-field"><span>服务名称</span>
            <input id="ms-name" className="input" value={item.name} maxLength={80} placeholder="给服务取个好记的名字" onChange={e => update({ name:e.target.value })} />
          </label>
          <label className="form-field"><span>生成类型</span>
            <select className="select" value={item.kind} onChange={e => update(item.protocol === 'ark' ?
              { kind:'image', protocol:'openai', endpoint:'' } : { kind:e.target.value as MediaKind })}>
              <option value="image">图像</option><option value="video">视频</option>
            </select>
          </label>
          <label className="form-field"><span>接入协议</span>
            <select className="select" value={item.protocol} onChange={e => update({ protocol:e.target.value as MediaProfile['protocol'],
              endpoint:e.target.value === 'ark' ? arkEndpoint : item.endpoint === arkEndpoint ? '' : item.endpoint })}>
              {video && <option value="ark">火山方舟</option>}
              <option value="openai">{protocolName({ kind:item.kind,protocol:'openai' })}</option>
              <option value="mcp">MCP · Streamable HTTP</option>
            </select>
          </label>
          <label className="form-field"><span>模型 ID{mcp && '（可选）'}</span>
            <input className="input" spellCheck={false} value={item.model} maxLength={160} placeholder={mcp ? '按工具要求填写' : '服务商提供的模型名称'} onChange={e => update({ model:e.target.value })} />
          </label>
        </div>
        <label className="form-field"><span>服务地址</span>
          <input className="input" type="url" spellCheck={false} value={item.endpoint} maxLength={1024}
            placeholder={mcp ? 'https://example.com/mcp' : video ? 'https://example.com/v1' : 'https://api.openai.com/v1'}
            onChange={e => update({ endpoint:e.target.value })} />
        </label>
        <p className="meta">{mcp ? '填写完整的 HTTP MCP 端点。' : item.protocol === 'ark' ? '使用方舟视频生成任务接口。' : video ? '仅用于支持 /videos 任务接口的兼容服务。' : '填到版本号即可，按需调用 /images/generations 或 /images/edits。'}地址里不要放密钥。</p>
        <label className="form-field"><span>密钥（Bearer）</span>
          <input className="input" ref={keyInput} type="password" autoComplete="new-password" spellCheck={false} disabled={clearKey} maxLength={4096}
            placeholder={current?.hasKey ? '留空沿用本机已保存的密钥' : '无需鉴权可留空'} />
        </label>
        {current?.hasKey && <label><input type="checkbox" checked={clearKey} onChange={e => clear(e.target.checked)} /> 清除原密钥</label>}
        {mcp && <>
          <label className="form-field"><span>MCP 工具名</span>
            <input className="input" value={item.tool} spellCheck={false} placeholder={video ? 'generate_video' : 'generate_image'} maxLength={128}
              onChange={e => update({ tool:e.target.value })} />
          </label>
          <div className="ms-pair">
            {parameter('promptKey','提示词参数','prompt')}
            {item.model.trim() && parameter('modelKey','模型参数','默认 model')}
            {parameter('firstKey',video ? '首帧参数' : '参考图参数',video ? 'first_frame' : 'image')}
            {video && parameter('lastKey','尾帧参数','last_frame')}
            {parameter('sizeKey','尺寸或比例参数','size')}
            {video && parameter('secondsKey','时长参数（秒）','seconds')}
          </div>
          <p className="meta">按工具定义填写参数名。不支持的可选项留空。图片会以 data URL 字符串传入。</p>
        </>}
      </fieldset> : removing ? <p>将从本机移除「{removing.name}」的配置和密钥。已生成的作品会保留。</p> : <>
        <p>每个模型或 MCP 工具可以单独配置。密钥保存在本机，生成时用于所选服务的身份验证。添加服务时不会向外发送请求。</p>
        {profiles.isPending ? <div className="skeleton" aria-label="读取影像服务" /> : profiles.isError ?
          <p role="alert">无法读取影像服务。<button className="btn" onClick={() => void profiles.refetch()}>重试</button></p>
          : !profiles.data.length ? <p className="ms-blank">可以先接一项图像服务做概念图，再接视频服务把画面变成镜头。</p> :
          profiles.data.map(profile => <div key={profile.id} className="ms-service-row">
            <div><strong>{profile.name}</strong> <span className="meta">{mediaName[profile.kind]} · {protocolName(profile)}{pending.has(profile.id) && ' · 生成中'}</span>
              <p className="meta">{[new URL(profile.endpoint).host,profile.model,profile.tool].filter(Boolean).join(' · ')}</p>
            </div>
            <button className="btn btn-sm" disabled={pending.has(profile.id)} onClick={() => {
              const { hasKey:_, ...draft } = profile;
              open(draft);
            }} aria-label={'编辑 ' + profile.name}>编辑</button>
            <button className="icon-button" disabled={pending.has(profile.id)} onClick={() => { fail(''); remove(profile); }} aria-label={'删除 ' + profile.name}><Icon name="trash" /></button>
          </div>)}
      </>}
    </div>
    {error && <p role="alert" className="hint-bar">{error}</p>}
    <div className="modal-actions ms-actions">
      {discard ? <>
        <span className="meta" role="status">服务配置还没保存。</span>
        <button className="btn" id="ms-keep" onClick={back}>继续编辑</button>
        <button className="btn btn-danger" onClick={() => open()}>放弃更改</button>
      </> : <>
        <button id="ms-cancel" className="btn" disabled={busy} onClick={back}>{item || removing ? '取消' : '完成'}</button>
        {item ? <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存服务'}</button> :
          removing ? <button className="btn btn-danger" disabled={busy} onClick={() => void erase()}>{busy ? '删除中…' : '确认删除'}</button> :
          <button id="ms-add" className="btn btn-primary" disabled={!profiles.data} onClick={() => open(blank(kind))}><Icon name="plus" />添加服务</button>}
      </>}
    </div>
  </Modal>;
}
