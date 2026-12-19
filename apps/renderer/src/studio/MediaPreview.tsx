import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { STUDIO_REFERENCE_LIMIT, type MediaAsset, type MediaFrame, type StudioReference } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { CopyButton } from '../components/DiscussionControls';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { Icon } from '../workbench/Icon';
import { mediaKey } from './mediaSession';
import { mediaName } from './MediaProfiles';
import { previewReference } from './References';

export const referenceKey = (topicId:string) => ['studio-references',topicId];
type Source = { frame:MediaFrame; image?:string; asset?:MediaAsset };
export function frameSources(items:StudioReference[], assets:MediaAsset[]):Source[] {
  return [
    ...items.filter(item => item.image).map(item => ({ frame:{referenceId:item.id,revision:item.revision},image:item.image })),
    ...assets.filter(item => item.kind === 'image').map(asset => ({ frame:{assetId:asset.id},asset })),
  ];
}
export function resolveFrame(frame:MediaFrame | undefined, sources:Source[]) {
  if (!frame) return null;
  return sources.find(({frame:item}) => 'assetId' in frame ? 'assetId' in item && frame.assetId === item.assetId :
    'referenceId' in item && frame.referenceId === item.referenceId && frame.revision === item.revision);
}

function useBlobURL(blob?:Blob) {
  const [url, setURL] = useState('');
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setURL(next);
    return () => URL.revokeObjectURL(next);
  },[blob]);
  return blob ? url : '';
}
function useAssetURL(asset:MediaAsset) {
  const data = useQuery({ queryKey:['media-blob',asset.topicId,asset.id],
    queryFn:({signal}) => api.mediaBlob(asset.topicId,asset.id,signal), gcTime:0, staleTime:Infinity, retry:false });
  return { url:useBlobURL(data.data), data };
}
function Thumbnail({ url }: {url:string}) {
  const [failed, fail] = useState(false);
  return failed ? <span>无法预览</span> : <img src={url} alt="" onError={() => fail(true)} />;
}

function ThumbImage({ asset }: { asset:MediaAsset }) {
  const {url,data} = useAssetURL(asset);
  return url ? <Thumbnail url={url}/> : data.isError ? '读取失败' : <Icon name="frames" />;
}

function AssetThumb({ asset }: { asset:MediaAsset }) {
  const cell = useRef<HTMLSpanElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => show(!!entries[0]?.isIntersecting));
    if (cell.current) observer.observe(cell.current);
    return () => observer.disconnect();
  },[]);
  return <span className="ms-thumb" ref={cell}>{visible && <ThumbImage asset={asset}/>}</span>;
}
export function FrameThumb({ source }: {source:Source}) {
  return source.image ? <Thumbnail url={source.image} key={'referenceId' in source.frame ? source.frame.referenceId+source.frame.revision : undefined}/>
    : source.asset ? <AssetThumb key={source.asset.id} asset={source.asset} /> : null;
}

// 确认页固定检查此次将发送的原图。缩略图可能已从缓存读出，不能作为可发送的依据。
export function useReviewImage(id:string, frame:MediaFrame | undefined, sources:Source[]) {
  const source = resolveFrame(frame,sources);
  const query = useQuery({
    queryKey:['media-review',id,frame], enabled:!!source, gcTime:0, retry:false, refetchOnMount:'always',
    queryFn:async ({signal}) => {
      if (!frame) return null;
      if ('assetId' in frame) return api.mediaBlob(id,frame.assetId,signal);
      const refs = await queryClient.fetchQuery({queryKey:referenceKey(id), queryFn:() => api.studioReferences(id), staleTime:0, retry:false});
      return refs.find(item => item.id === frame.referenceId && item.revision === frame.revision)?.image ?? null;
    },
  });
  const blobURL = useBlobURL(query.data instanceof Blob ? query.data : undefined);
  const url = typeof query.data === 'string' ? query.data : blobURL;
  const [state, set] = useState<{url:string; decoded:boolean}>();
  const ready = !!source && !query.isFetching && !query.isError && !!url && state?.url === url && !!state.decoded;
  const error = !source || query.data === null ? '原图已变更或移除' : query.isError ? '无法读取原图' :
    state?.url === url && !state.decoded ? '无法显示原图' : '';
  return {
    ready:!frame || ready, error, url, complete:(decoded:boolean) => set({url,decoded}),
  };
}

export function ReviewImage({ image, label }: {image:ReturnType<typeof useReviewImage>; label:string}) {
  const {ready,error,url,complete} = image;
  return <figure className="ms-review-frame">
    {error ? <p role="alert">{label}{error}，请返回重选或移除。</p> : <>
      {url && <img src={url} alt={label} onError={() => complete(false)} onLoad={e => {
        const img = e.currentTarget;
        void img.decode().then(() => complete(img.naturalWidth > 0),() => complete(false));
      }}/>}
      <figcaption>{ready ? label : '正在检查' + label + '…'}</figcaption>
    </>}
  </figure>;
}

export function FramePicker({ topicId, label, sources, choose, close }: {
  topicId:string; label:string; sources:Source[]; choose:(frame:MediaFrame) => void; close:() => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [image, preview] = useState('');
  async function open(file:File) {
    if (busy) return;
    wait(true);
    fail('');
    const url = await previewReference(file).catch(() => undefined);
    if (url) preview(url);
    else fail('请选择 16 MB 以内的 PNG、JPEG 或 WebP。');
    wait(false);
  }
  async function save() {
    if (!image || busy) return;
    wait(true);
    fail('');
    try {
      const item = await api.saveStudioReference(topicId,{id:crypto.randomUUID(), revision:0, image, keep:'', avoid:'', link:''});
      await queryClient.cancelQueries({ queryKey:referenceKey(topicId) });
      queryClient.setQueryData<StudioReference[]>(referenceKey(topicId),old => [item,...(old ?? [])]);
      choose({referenceId:item.id, revision:item.revision});
    } catch (e) {
      fail(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally { wait(false); }
  }
  return <Modal title={'选择' + label} width={680} onClose={() => { if (!busy) close(); }} initialFocus="#ms-import">
    <div className="modal-body ms-dialog">
      <div className="row-actions">
        <button id="ms-import" className="btn" disabled={busy} onClick={() => input.current?.click()}><Icon name="plus" />{image ? '更换图片' : '从本机选择'}</button>
        <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择本机图片" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void open(file);
        }} />
        <span className="meta">确认后将静态副本保存至参考板，最长边 1600 像素。</span>
      </div>
      {image ? <img src={image} className="ms-import" alt={'预览' + label} /> : <>
        <p className="meta">也可选择本话题的参考图或已生成图片。参考板最多可存 {STUDIO_REFERENCE_LIMIT} 条。</p>
        <div className="ms-frame-grid">{sources.map((source,i) =>
          <button key={source.asset?.id ?? i} disabled={busy} onClick={() => choose(source.frame)}>
            <FrameThumb source={source} /><span>{source.asset ? '生成图' : '参考图'} {i + 1}</span>
          </button>)}</div>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="modal-actions">
      <button className="btn" disabled={busy} onClick={close}>取消</button>
      {image && <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>保存并选用</button>}
    </div>
  </Modal>;
}

export function AssetPreview({ asset, sources, usePrompt, chooseFrame, busy, removed }: {
  asset:MediaAsset; sources:Source[]; usePrompt:(text:string) => void; chooseFrame:(slot:'first'|'last') => void; busy:boolean; removed:() => void;
}) {
  const { url,data } = useAssetURL(asset);
  const [decodeError, failed] = useState(false);
  const [modal, open] = useState<'delete'|'zoom'|'info'>();
  const [error, fail] = useState('');
  const [waiting, wait] = useState(false);
  const image = asset.kind === 'image';
  const download = url && <a className="btn btn-sm" href={url} download={'WILDLIT-' + asset.id + '.' + asset.mime.split('/')[1]}>
    <Icon name="import" />下载{mediaName[asset.kind]}</a>;
  const info = [asset.name,asset.model,asset.tool,asset.size,asset.seconds && asset.seconds + ' 秒'].filter(Boolean).join(' · ');
  async function erase() {
    if (waiting) return;
    wait(true);
    fail('');
    try {
      await api.deleteMediaAsset(asset.topicId,asset.id);
      const queryKey = mediaKey(asset.topicId);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MediaAsset[]>(queryKey,old => old?.filter(row => row.id !== asset.id));
      removed();
    } catch (e) {
      fail(e instanceof Error ? e.message : '删除失败，请重试。');
    } finally { wait(false); }
  }
  return <>
    <div className="ms-screen">
      {data.isError ? <p role="alert">无法读取作品。<button className="btn" onClick={() => void data.refetch()}>重试</button></p> :
        !url ? <div className="skeleton" aria-label="加载作品" /> : decodeError ? <p role="alert">本机无法预览这个格式，可以下载后查看。</p> :
        image ? <button className="ms-full" onClick={() => open('zoom')} aria-label="放大图像"><img src={url} alt="生成的图像" onError={() => failed(true)} /></button> :
        <video src={url} controls preload="metadata" aria-label="生成的视频" onError={() => failed(true)} />}
    </div>
    <div className="row-actions ms-asset-actions">
      <button className="btn btn-sm" onClick={() => open('info')}><Icon name="info" />生成详情</button>
      {image && <>
        <button className="btn btn-sm" disabled={busy} onClick={() => chooseFrame('first')}>用作视频首帧</button>
        <button className="btn btn-sm" disabled={busy} onClick={() => chooseFrame('last')}>用作视频尾帧</button>
      </>}
      <span className="spacer" />
      {download}
      <button className="icon-button" disabled={busy} aria-label="删除作品" onClick={() => open('delete')}><Icon name="trash" /></button>
    </div>
    {modal && <Modal width={modal === 'zoom' ? 1280 : 560} title={modal === 'delete' ? '删除这件作品？' : modal === 'zoom' ? '查看图像' : '生成详情'}
      initialFocus="#ms-asset-close" onClose={() => { if (!waiting) open(undefined); }}>
      <div className="modal-body ms-dialog">
        {modal === 'zoom' ? <img className="ms-zoom" src={url} alt="查看生成的图像" /> :
          modal === 'info' ? <>
            <p>{info}</p>
            <div className="row-actions"><span className="meta">{new Date(asset.createdAt).toLocaleString()} · {asset.mime} · {(asset.bytes/1048576).toFixed(2)} MB</span>
              <CopyButton label="复制生成描述" text={asset.prompt} /></div>
            <p className="ms-review">{asset.prompt}</p>
            <div className="ms-pair">{(['first','last'] as const).map(key => {
              if (!asset[key]) return null;
              const source = resolveFrame(asset[key],sources);
              return <figure className="ms-review-frame" key={key}>
                {source ? <FrameThumb source={source}/> : <span className="meta">原图已变更或移除</span>}
                <figcaption>{image ? '参考图' : key === 'first' ? '首帧' : '尾帧'}</figcaption>
              </figure>;
            })}</div>
          </> : <p>将从本机删除这件作品，之后不能再用它做参考或首尾帧。已经下载或生成的其他作品会保留。</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn" id="ms-asset-close" disabled={waiting} onClick={() => open(undefined)}>返回</button>
        {modal === 'delete' ? <button className="btn btn-danger" disabled={busy || waiting} onClick={() => void erase()}>确认删除</button> :
          modal === 'zoom' ? download :
          <button className="btn btn-primary" disabled={busy} onClick={() => { open(undefined); usePrompt(asset.prompt); }}>加入当前描述</button>}
      </div>
    </Modal>}
  </>;
}

export function Filmstrip({ assets, selected, select }: {assets:MediaAsset[]; selected?:MediaAsset; select:(id:string) => void}) {
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rail.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block:'nearest',inline:'nearest' });
  }, [selected?.id]);
  return <div className="ms-filmstrip" ref={rail} aria-label="本话题的影像" role="group">
    {assets.map((asset,i) => <button key={asset.id} aria-pressed={selected?.id === asset.id} onClick={() => select(asset.id)}
      aria-label={'查看' + mediaName[asset.kind] + ' ' + (assets.length-i)} title={asset.prompt.slice(0,120)}>
      {asset.kind === 'image' ? <AssetThumb asset={asset}/> : <span className="ms-thumb"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M8 5v14l11-7Z"/></svg></span>}
      <span>{mediaName[asset.kind]} {String(assets.length-i).padStart(2,'0')}</span>
    </button>)}
  </div>;
}
