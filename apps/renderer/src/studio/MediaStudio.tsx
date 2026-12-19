import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GenerateMediaSchema, workItems, type GenerateMedia, type MediaKind, type MediaProfile, type Topic } from '@inkframe/shared';
import { CopyButton } from '../components/DiscussionControls';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { useWorkspaceStatus } from '../settings/WorkspacePages';
import { useUi, type View } from '../store';
import { Icon } from '../workbench/Icon';
import { createWorld } from './createWorld';
import { originName, readLocal, storeLocal, useTopic, useTopicDirectory } from './topics';
import { DirectoryMore } from './DirectoryMore';
import { materialName, mediaDescription } from './brief';
import { MediaProfiles, mediaName, protocolName, useMediaProfiles } from './MediaProfiles';
import { AssetPreview, Filmstrip, FramePicker, FrameThumb, ReviewImage, useReviewImage, frameSources, referenceKey, resolveFrame } from './MediaPreview';
import { capabilities, generate, makeRequest, mediaKey, readDraft, useMediaJobs, type Draft } from './mediaSession';
import '../styles/media.css';

type Page = Extract<View,{kind:'media'}>;
type Props = Omit<Page,'kind'>;
const labels = { first:'首帧', last:'尾帧' };
const slots = ['first','last'] as const;
type Slot = typeof slots[number];
const kinds:MediaKind[] = ['image','video'];

function MediaMaterials({ topic, branch, draft, use, close }: {
  topic:Topic; branch:string; draft:string; use:(value:string, ids:string[]) => void; close:() => void;
}) {
  const [selected, select] = useState<string[]>([]);
  const [query, search] = useState('');
  const items = workItems(topic,branch).filter(i => !i.check);
  const chosen = items.filter(i => selected.includes(i.id));
  const text = mediaDescription(chosen);
  const size = [draft,text].filter(Boolean).join('\n').length;
  const visible = items.filter(i => [materialName(i),i.body].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <Modal title="选取材料" width={650} initialFocus="#ms-search" onClose={close}>
    <div className="modal-body ms-dialog">
      <p>从「{topic.title}」{branch ? '的「' + branch + '」分支' : ''}选几段文字。只会追加到描述里，可以继续修改。</p>
      <input type="search" className="input" id="ms-search" placeholder="搜索设定、小说、镜头和玩法" aria-label="搜索材料" value={query} onChange={e => search(e.target.value)}/>
      {!items.length ? <p className="ms-blank">还没有可带入的材料。回到构思稿，记下一条设定、场景或镜头再来试试。</p> :
        !visible.length ? <p>没有匹配的材料。</p> : visible.map(i => <label key={i.id} className="ms-material">
          <input type="checkbox" disabled={selected.length >= 24 && !selected.includes(i.id)} checked={selected.includes(i.id)} onChange={e => select(e.target.checked ? [...selected,i.id] : selected.filter(id => id !== i.id))}/>
          <span><small>{materialName(i)} · {originName[i.origin]} · {i.state === 'decided' ? '已定' : '待定'}</small>{i.body}</span>
        </label>)}
    </div>
    <div className="modal-actions ms-actions">
      <span className="meta">{size > 12000 ? '合并后超过 12000 字，请减少选择。' : '已选 ' + chosen.length + ' / 24 条'}</span>
      <button className="btn" onClick={close}>返回</button>
      <button className="btn ms-primary" disabled={!text || size > 12000} onClick={() => use(text,chosen.map(i => i.id))}>加入描述</button>
    </div>
  </Modal>;
}

export function MediaStudio(props:Props) {
  const workspace = useWorkspaceStatus();
  const current = useTopic(props.id);
  const worlds = useTopicDirectory({purpose:'plan'});
  if (current.isError || workspace.isError) return <div className="empty" role="alert">没有读到本机的创作空间。
    <button className="btn" onClick={() => { if (props.id) void current.refetch(); void workspace.refetch(); }}>重试</button></div>;
  if (current.isLoading || !workspace.data) return <div className="skeleton" aria-label="读取创作空间" style={{height:140}}/>;
  if (props.id && current.data?.purpose !== 'plan') return <div className="empty">这份构思已经移除。
    <button className="btn" onClick={() => useUi.getState().setView({kind:'media'})}>打开图像与视频</button></div>;
  const prefix = 'inkframe:studio:' + workspace.data.dataDir + ':plan:';
  const base = prefix + (props.id || 'new') + ':media:' + (props.branch || '') + ':';
  return <Workspace {...props} topic={current.data ?? undefined} worlds={worlds} key={base+(props.assetId ?? '')} prefix={prefix} base={base} />;
}

function Workspace({ id = '', type:kind = 'image', branch, direction, initial, assetId, fromIdeas, topic, worlds, prefix, base }:Props & {
  topic?:Topic; worlds:ReturnType<typeof useTopicDirectory>; prefix:string; base:string;
}) {
  const video = kind === 'video';
  const profiles = useMediaProfiles();
  const assets = useQuery({queryKey:mediaKey(id),queryFn:() => api.mediaAssets(id),enabled:!!id,staleTime:0,gcTime:0,retry:false});
  const refs = useQuery({queryKey:referenceKey(id),queryFn:() => api.studioReferences(id),enabled:!!id,staleTime:0,gcTime:0,retry:false});
  const [drafts, edit] = useState(() => ({image:readDraft(base + 'image'), video:readDraft(base + 'video')}));
  const [name, setName] = useState(() => id ? '' : readLocal(base + 'name'));
  const [nameUnsaved, warnName] = useState(false);
  const [creating, wait] = useState(false);
  const [error, fail] = useState('');
  const [unsaved, warn] = useState(false);
  const [manager, configure] = useState(false);
  const [materials, browse] = useState(false);
  const [selected, select] = useState(assetId ?? '');
  const [slot, pick] = useState<Slot>();
  const [review, show] = useState<{ profile:MediaProfile; input:GenerateMedia }>();
  const [incoming, offer] = useState<{kind:MediaKind; text:string; ids?:string[]}>();
  const input = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const jobs = useMediaJobs();
  const job = jobs[id];
  const choicesForWorld = topic && !worlds.items.some(w => w.id === id) ? [topic,...worlds.items] : worlds.items;
  const busy = !!job?.pending;
  const choices = (profiles.data ?? []).filter(profile => profile.kind === kind);
  const draft = drafts[kind];
  const profile = draft.profileId ? choices.find(p => p.id === draft.profileId) : choices[0];
  const caps = capabilities(kind,profile);
  const items = assets.data ?? [];
  const asset = selected ? items.find(a => a.id === selected) : items[0];
  const sources = frameSources(refs.data ?? [],items);
  const label = (slot:Slot) => video ? labels[slot] : '参考图';
  const frame = (slot:Slot) => resolveFrame(draft[slot],sources);
  const selectedFrames = slots.filter(key => frame(key));

  function update(change:Partial<Draft>, target:MediaKind = kind) {
    const next = { ...drafts[target], ...change };
    edit({ ...drafts,[target]:next });
    warn(!storeLocal(base + target,JSON.stringify(next)));
    fail('');
    if (job?.error) useMediaJobs.setState({ [id]:{} });
  }
  function navigate(next:Page) {
    useUi.setState({view:next});
  }
  function changeKind(type:MediaKind) {
    fail('');
    navigate({kind:'media', id:id || undefined, type, branch, direction, assetId});
  }
  function changeWorld(next:string) {
    navigate({kind:'media', id:next || undefined, type:kind, initial:!id ? draft.prompt : undefined});
  }
  function useProfile(p:MediaProfile) {
    update({profileId:p.id,size:'',seconds:''},p.kind);
    changeKind(p.kind);
  }
  function add(text:string,ids?:string[]) {
    const result = [draft.prompt,text].filter(Boolean).join('\n');
    if (result.length > 12000) {
      offer({text,kind,ids});
      fail('合并后超过 12000 字。请先缩短描述，或选用新内容。');
      return;
    }
    if (incoming?.kind === kind && incoming.text === text) offer(undefined);
    const sources = [...new Set([...(draft.fromIdeas ?? []), ...(ids ?? [])])];
    if (sources.length > 24) { fail('最多关联 24 条材料，请减少选择。'); return; }
    update({prompt:result,fromIdeas:sources});
    input.current?.focus();
  }
  useEffect(() => {
    if (!initial) return;
    if (initial !== draft.prompt) {
      if (draft.prompt) offer({text:initial,kind,ids:fromIdeas});
      else update({prompt:initial,fromIdeas});
    } else if (fromIdeas) update({fromIdeas});
    // 消费一次性文字。切换类型、前进或后退时不重复插入。
    navigate({kind:'media',id:id || undefined,type:kind,branch,direction});
  },[initial]);
  async function create() {
    if (creating) return;
    if (!name.trim()) { title.current?.focus(); fail('请填写构思名称，或在上方选择已有构思。'); return; }
    wait(true);
    fail('');
    const current = useUi.getState().view;
    try {
      const topic = await createWorld(name.trim());
      const target = prefix + topic.id + ':media::';
      for (const type of kinds) {
        if (storeLocal(target + type,JSON.stringify(drafts[type]))) storeLocal(base + type,'');
      }
      if (readLocal(base + 'name') === name) storeLocal(base + 'name','');
      if (useUi.getState().view === current) changeWorld(topic.id);
    } catch (e) { fail(e instanceof Error ? e.message : '未能创建构思，请重试。'); }
    finally { wait(false); }
  }
  function preview() {
    fail('');
    if (!id) { title.current?.focus(); fail('请先创建或选择一个构思保存作品。'); return; }
    if (!profile) { configure(true); return; }
    if (!draft.prompt.trim()) { input.current?.focus(); fail('先描述一下你想看见的画面。'); return; }
    const available = new Set(topic && workItems(topic,branch ?? '').filter(i => !i.check).map(i => i.id));
    if (draft.fromIdeas?.some(source => !available.has(source))) { fail('关联材料已变化，请先解除关联或重新选取。'); return; }
    const request = makeRequest(profile,draft,branch ?? '');
    for (const key of slots) {
      if (draft[key] && !caps[key]) { fail('这个服务不支持' + label(key) + '。请移除它或更换服务。'); return; }
      if (request[key] && !frame(key)) { fail(label(key) + '已变化，请重新选择或移除。'); return; }
    }
    if (request.last && !request.first && profile.protocol === 'ark') { fail('方舟视频使用尾帧时还需要一张首帧。'); return; }
    if (!GenerateMediaSchema.safeParse(request).success) { fail('请检查描述和参数。尺寸如 1280x720，比例如 16:9，时长请填 1 至 120 的整数。'); return; }
    show({profile,input:request});
  }
  async function submit() {
    if (!review || busy) return;
    show(undefined);
    const result = await generate(id,review.profile,review.input);
    if (result) select(result.id);
  }
  const loading = id && (assets.isPending || refs.isPending);
  const ratio = profile?.protocol === 'ark';
  const mcp = profile?.protocol === 'mcp';
  const sizes = ratio ? ['16:9','9:16','1:1','4:3','3:4','21:9'] :
    video ? ['1280x720','720x1280'] : ['1024x1024','1536x1024','1024x1536'];
  return <section className="media-studio" aria-label="影像工作台">
    <header className="ms-top">
      <h1>影像</h1>
      <div className="ms-project">
        <Icon name="world" />
        <select aria-label="所属构思" value={id} disabled={creating || unsaved || nameUnsaved} onChange={e => changeWorld(e.target.value)}>
          <option value="">新建构思</option>
          {choicesForWorld.map(w => <option value={w.id} key={w.id}>{w.title}{jobs[w.id]?.pending ? ' · 生成中' : ''}</option>)}
        </select>
        <DirectoryMore directory={worlds}/>
      </div>
      {id && <button className="btn btn-ghost" onClick={() => useUi.getState().setView({
        kind:'world',id,branch,direction:direction ?? kind,
      })}>回到构思稿<Icon name="right" /></button>}
      <span className="spacer" />
      {id && <button className="btn btn-ghost" onClick={() => useUi.getState().setView({kind:'trails',id})}>脉络</button>}
      <button className="btn btn-ghost" disabled={busy} onClick={() => configure(true)}><Icon name="settings" />影像服务</button>
    </header>
    <div className="ms-desk">
      {(asset || selected || selectedFrames.length > 0 || (!!id && (assets.isError || assets.isPending))) && <div className="ms-stage">
        <div className="ms-stage-label"><span>{asset ? '作品预览' : selectedFrames.length ? '参考预览' : '预览'}</span>
          <span>{asset ? [asset.name,asset.size,asset.seconds && asset.seconds + ' 秒'].filter(Boolean).join(' · ') : topic?.title}</span>
        </div>
        {id && assets.isPending ? <div className="ms-screen skeleton" aria-label="读取作品" /> :
          assets.isError ? <div className="ms-screen" role="alert">未能读取作品。<button className="btn" onClick={() => void assets.refetch()}>重试</button></div> :
          selected && !asset ? <div className="ms-screen" role="alert">找不到这条影像。<button className="btn" onClick={() => select('')}>关闭</button></div> :
          asset ? <AssetPreview key={asset.id} asset={asset} sources={sources} usePrompt={add} busy={busy}
            chooseFrame={key => {
              update({[key]:{assetId:asset.id}},'video');
              changeKind('video');
            }} removed={() => select('')} /> :
            selectedFrames.length ? <div className="ms-screen ms-selected">
              {selectedFrames.map(key => <figure key={key}>
                <FrameThumb source={frame(key)!}/><figcaption>{label(key)}</figcaption>
              </figure>)}
            </div> : null}
        {items.length ? <>
          <h2>全部影像 <small>{items.length}</small></h2>
          <Filmstrip assets={items} selected={asset} select={select}/>
        </> : null}
      </div>}
      <div className="ms-controls">
        <div className="ms-type" role="group" aria-label="生成类型">
          {kinds.map(type => <button key={type} aria-pressed={kind === type} onClick={() => changeKind(type)} disabled={creating || busy}>
            {type === 'image' ? <Icon name="frames" /> : <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" fill="none" aria-hidden="true">
              <rect x="2" y="6" width="13" height="12" rx="3"/><path d="M15 10 22 6v12l-7-4Z"/></svg>}
            {mediaName[type]}
          </button>)}
        </div>
        {!id && <div className="ms-origin">
          <label htmlFor="ms-world">新构思名称</label>
          <div className="row">
            <input className="input" id="ms-world" maxLength={100} ref={title} disabled={creating} value={name}
              placeholder="比如，远山来信" onChange={e => { setName(e.target.value); warnName(!storeLocal(base + 'name',e.target.value)); }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat) void create(); }} />
            <button className="btn" disabled={creating} onClick={() => void create()}>{creating ? '创建中…' : '创建构思'}</button>
          </div>
          <p className="meta">可以先写描述。生成前创建或选择一个构思保存作品。</p>
        </div>}
        <fieldset disabled={creating || busy}>
          <div className="ms-field">
            <div className="row-actions"><label htmlFor="ms-prompt">{video ? '镜头描述' : '画面描述'}</label>
              {topic && <button className="ms-from-world" onClick={() => browse(true)}><Icon name="world" />选取材料</button>}
              <span className="spacer"/>
              <span className="meta">{draft.prompt.length} / 12000</span></div>
            {incoming?.kind === kind && <div className="ms-incoming">
              <p>已有本机草稿，带入的描述将单独保留到离开本页。</p>
              <p className="ms-review">{incoming.text}</p>
              <div className="row-actions">
                <button className="btn btn-sm" onClick={() => add(incoming.text,incoming.ids)}>追加</button>
                <button className="btn btn-sm" onClick={() => { update({prompt:incoming.text,fromIdeas:incoming.ids}); offer(undefined); }}>替换原稿</button>
                <button className="btn btn-sm btn-ghost" onClick={() => offer(undefined)}>忽略</button>
              </div>
            </div>}
            <textarea className="textarea" id="ms-prompt" ref={input} rows={6} maxLength={12000} value={draft.prompt}
              placeholder={video ? '景别、运镜、主体动作、声音与节奏…' : '主体、构图、光线和质感…'}
              onChange={e => update({prompt:e.target.value,fromIdeas:undefined})}/>
            <div className="row-actions ms-prompt-actions">
              {!!draft.fromIdeas?.length && <>
                <span className="meta">关联 {draft.fromIdeas.length} 条材料，改写后解除关联</span>
                <button className="btn-text" onClick={() => update({fromIdeas:undefined})}>解除关联</button>
              </>}
              <span className="spacer"/>
              {draft.prompt.trim() && <CopyButton text={draft.prompt.trim()} label="复制提示词"/>}
            </div>
          </div>
          {!!id && refs.isError && <p role="alert">参考板读取失败。<button className="btn" onClick={() => void refs.refetch()}>重试</button></p>}
          <div className="ms-slots">
            {slots.map(key => {
              if ((!video && key === 'last') || (!caps[key] && !draft[key])) return null;
              const source = frame(key);
              return <div className="ms-slot" key={key} data-active={!!source}>
                <button className="ms-pick" disabled={!id || !caps[key] || !!loading || assets.isError || refs.isError}
                  aria-label={'选择' + label(key)} onClick={() => pick(key)}>
                  {source ? <FrameThumb source={source}/> : <Icon name="plus"/>}
                  <span>{label(key)} {!caps[key] ? '· 不支持' : draft[key] && !loading && !source ? '· 已失效' : !draft[key] ? '· 可选' : ''}</span>
                </button>
                {draft[key] && <button className="icon-button" aria-label={'移除' + label(key)} onClick={() => update({[key]:undefined})}><Icon name="close" /></button>}
              </div>;
            })}
          </div>
          <div className="ms-field">
            <label htmlFor="ms-service">{mediaName[kind]}服务</label>
            {profiles.isError ? <p role="alert">读取服务失败。<button className="btn" onClick={() => void profiles.refetch()}>重试</button></p> :
              profiles.isPending ? <div className="skeleton" aria-label="读取服务"/> :
              choices.length ? <select id="ms-service" className="select" value={profile?.id ?? ''} onChange={e => {
                const target = choices.find(p => p.id === e.target.value);
                if (target) useProfile(target);
              }}>
                {!profile && <option value="">原服务不可用，请重新选择</option>}
                {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {protocolName(p)}</option>)}
              </select> :
              <button className="btn ms-add-service" id="ms-service" aria-label="接入模型或 MCP 工具" onClick={() => configure(true)}><Icon name="plus"/>接入模型或 MCP 工具</button>}
          </div>
          {(caps.size || caps.seconds) && <div className="ms-pair">
            {caps.size && <div className="ms-field">
              <label htmlFor="ms-size">{mcp ? '尺寸或比例' : ratio ? '宽高比' : '尺寸'}</label>
              <input id="ms-size" className="input" maxLength={11} value={draft.size} placeholder="服务默认" onChange={e => update({size:e.target.value})}/>
              <div className="ms-presets">{sizes.map(size => <button key={size} aria-pressed={draft.size === size}
                onClick={() => update({size:draft.size === size ? '' : size})}>{size}</button>)}</div>
            </div>}
            {caps.seconds && <div className="ms-field">
              <label htmlFor="ms-seconds">时长（秒）</label>
              <input id="ms-seconds" className="input" min={1} max={120} type="number" value={draft.seconds} placeholder="服务默认" onChange={e => update({seconds:e.target.value})}/>
              <div className="ms-presets">{(ratio || mcp ? ['5','10'] : ['4','8','12']).map(seconds => <button key={seconds}
                aria-pressed={draft.seconds === seconds} onClick={() => update({seconds:draft.seconds === seconds ? '' : seconds})}>{seconds} 秒</button>)}</div>
            </div>}
          </div>}
        </fieldset>
        <div className="ms-submit">
          {(unsaved || nameUnsaved) && <p role="alert" className="hint-bar">本机草稿未能保存。离开前请复制未保存的文字。</p>}
          {(error || job?.error) && <p role="alert" className="hint-bar">{error || job?.error}</p>}
          {job?.pending ? <>
            <p role="status">正在生成{mediaName[job.pending.kind]}，可以离开本页。停止等待后，服务仍可能计费。</p>
            <button className="btn" onClick={() => job.pending?.controller.abort()}><Icon name="stop"/>停止等待</button>
          </> : !!choices.length && <>
            <button className="btn ms-primary" disabled={creating || !!loading || !profiles.data} onClick={preview}>
              <Icon name="frames"/>预览生成请求</button>
            <p className="meta">仅在你确认后发送描述、所选图片和参数。</p>
          </>}
        </div>
      </div>
    </div>
    {manager && <MediaProfiles kind={kind} choose={useProfile} close={() => configure(false)}/>}
    {topic && materials && <MediaMaterials topic={topic} branch={branch ?? ''} draft={draft.prompt} use={(text,ids) => { browse(false); add(text,ids); }}
      close={() => browse(false)} />}
    {slot && <FramePicker topicId={id} label={label(slot)} sources={sources} close={() => pick(undefined)}
      choose={source => { update({[slot]:source}); pick(undefined); }} />}
    {review && <MediaReview id={id} {...review} sources={sources} busy={busy} close={() => show(undefined)} submit={() => void submit()}/>}
  </section>;
}

function MediaReview({ id, profile, input, sources, busy, close, submit }: {
  id:string; profile:MediaProfile; input:GenerateMedia; sources:ReturnType<typeof frameSources>; busy:boolean; close:() => void; submit:() => void;
}) {
  const first = useReviewImage(id,input.first,sources);
  const last = useReviewImage(id,input.last,sources);
  const allowed = !busy && first.ready && last.ready;
  return <Modal title={'确认生成' + mediaName[profile.kind]} width={660} initialFocus="#ms-back" onClose={close}>
    <div className="modal-body ms-dialog">
      <div><strong>{profile.name} · {protocolName(profile)}</strong>
        <p>{profile.endpoint}</p>
        <p>{[profile.tool,profile.model,input.size,input.seconds && input.seconds + ' 秒'].filter(Boolean).join(' · ')}</p>
      </div>
      <p className="ms-review">{input.prompt}</p>
      {!!input.fromIdeas?.length && <p className="meta">已关联 {input.fromIdeas.length} 条材料。构思与分支标记仅在本机保存。</p>}
      <div className="ms-pair">
        {input.first && <ReviewImage image={first} label={profile.kind === 'image' ? '参考图' : '首帧'}/>}
        {input.last && <ReviewImage image={last} label="尾帧"/>}
      </div>
      <p>会把上方内容发送给这项服务，可能产生费用。服务返回链接时，应用会从指定的公网 HTTPS 地址下载作品。结果和描述保存在本机，不参与同步。</p>
    </div>
    <div className="modal-actions">
      <button className="btn" id="ms-back" onClick={close}>返回编辑</button>
      <button className="btn ms-primary" disabled={!allowed} onClick={() => { if (allowed) submit(); }}>确认发送并生成</button>
    </div>
  </Modal>;
}
