import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ReferenceImageSchema, ReferenceLinkSchema, STUDIO_REFERENCE_LIMIT, type StudioReference,
} from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { CopyButton } from '../components/DiscussionControls';
import type { TopicModelState } from './TopicModel';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import '../styles/references.css';

interface Props {
  topicId: string;
  model?: TopicModelState['current'];
  draft: string;
  onDraft: (value: string) => void;
  onClose: () => void;
}

// 只保存屏幕参考尺寸的静态副本，不保留原文件名、路径或 EXIF。
export async function previewReference(file: File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) return;
  const image = await createImageBitmap(file);
  try { return referenceThumbnail(image); }
  finally { image.close(); }
}

export function referenceThumbnail(image: ImageBitmap | HTMLImageElement) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1,1600 / Math.max(image.width,image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height);
  for (const quality of [0.88,0.68,0.48]) {
    const url = canvas.toDataURL('image/webp',quality);
    if (ReferenceImageSchema.safeParse(url).success) return url;
  }
}

function ReferenceContent({ item }: { item: StudioReference }) {
  return <>
    {item.image && <img src={item.image} alt="参考图" />}
    {item.link && <div className="reference-link"><span>{item.link}</span><CopyButton text={item.link} label="复制链接" /></div>}
    {item.keep && <p><b>参考</b>{item.keep}</p>}
    {item.avoid && <p><b>避开</b>{item.avoid}</p>}
  </>;
}

type Review = { images:StudioReference[]; target:NonNullable<Props['model']> };

function ImageReview({ topicId,draft,onDraft,onClose,review,back }: Props & { review:Review; back:() => void }) {
  const { images,target } = review;
  const [question, ask] = useState(images.length === 2 ? '这两张图给人的感觉有什么不同？挑一个细节说说。' : '这张图里，哪个细节最影响气氛？');
  const [answer, write] = useState('');
  const [selection, select] = useState('');
  const [error, fail] = useState('');
  const [waiting, wait] = useState(false);
  const running = useRef<AbortController>(undefined);
  useEffect(() => () => running.current?.abort(),[]);
  function stop() {
    running.current?.abort();
    running.current = undefined;
    wait(false);
    fail('已停止等待。图片可能已发送，问题已保留，可以修改后重试。');
  }
  async function send() {
    if (running.current || !question.trim()) return;
    const request = running.current = new AbortController();
    wait(true); fail('');
    try {
      const result = await api.inspectReferences(topicId,{
        ...target.ref,origin:target.origin,question,images:images.map(({ id,revision }) => ({ id,revision })),
      },request.signal);
      if (!request.signal.aborted) write(result.answer);
    } catch (e) {
      if (!request.signal.aborted) fail(e instanceof Error ? e.message : '看图失败，请重试。');
    } finally {
      if (running.current === request) { running.current = undefined; wait(false); }
    }
  }
  const combined = [draft,'【AI 看图建议】' + (selection || answer)].filter(Boolean).join('\n');
  return <Modal title="和 AI 看图" width={840} initialFocus={answer ? '#reference-answer' : '#reference-question'}
    onClose={waiting ? stop : back}>
    <div className="modal-body reference-body">
      <p><strong>{target.provider} · {target.ref.modelId}</strong>　{target.origin}</p>
      {!answer && <p>确认后仅发送下方图片、说明和问题，不带链接与聊天历史。模型需支持图片，调用可能产生费用。</p>}
      <div className="reference-grid is-review">{images.map((item,index) => <article key={item.id}>
        <b>图 {index + 1}</b><ReferenceContent item={{ ...item,link:'' }} />
      </article>)}</div>
      <label className="form-field"><span>看图问题</span>
        <textarea id="reference-question" className="textarea" rows={2} readOnly={waiting || !!answer}
          value={question} onChange={e => ask(e.target.value)} maxLength={1000} /></label>
      {answer && <label className="form-field"><span>AI 看图建议 · 可选取一段，离开后不保留回复</span>
        <textarea id="reference-answer" className="textarea" rows={6} readOnly value={answer}
          onSelect={e => select(answer.slice(e.currentTarget.selectionStart,e.currentTarget.selectionEnd).trim())} /></label>}
      {waiting && <p role="status">正在看图…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="modal-actions reference-actions">
      {waiting ? <button className="btn" onClick={stop}>停止看图</button> : <>
        <button className="btn" onClick={back}>返回参考板</button>
        {answer ? <>
          {combined.length > 6000 && <span className="meta">超过 6000 字，请选取较短的片段。</span>}
          <button className="btn btn-primary" disabled={combined.length > 6000}
            onClick={() => { onDraft(combined); onClose(); }}>{selection ? '选段加入草稿' : '建议加入草稿'}</button>
        </> : <button className="btn btn-primary" disabled={!question.trim()} onClick={() => void send()}>确认发送图片</button>}
      </>}
    </div>
  </Modal>;
}

export function References({ topicId,draft,model,onDraft,onClose }: Props) {
  const [review, setReview] = useState<Review>();
  const queryKey = ['studio-references',topicId];
  const list = useQuery({ queryKey, queryFn: () => api.studioReferences(topicId), gcTime:0, retry:false, refetchOnWindowFocus:false });
  const items = list.data ?? [];
  const [form, setForm] = useState<StudioReference>();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [selected, select] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const full = items.length >= STUDIO_REFERENCE_LIMIT;
  const empty = (): StudioReference => ({ id:crypto.randomUUID(), revision:0, link:'', keep:'', avoid:'' });
  const original = items.find(item => item.id === form?.id);
  const zoomed = zoom.length > 0;
  function back() {
    setConfirm(''); setError(''); setForm(undefined); setZoom([]);
    requestAnimationFrame(() => add.current?.focus());
  }
  function close() {
    if (busy) return;
    if (confirm) { setConfirm(''); setError(''); return; }
    if (form) {
      const before = original ?? empty();
      if (form.image !== before.image || form.link !== before.link || form.keep !== before.keep || form.avoid !== before.avoid) {
        setConfirm('discard'); return;
      }
    }
    if (zoomed || form) back();
    else onClose();
  }
  async function load(file: File) {
    if (busy) return;
    setBusy('正在缩放图片…'); setError('');
    const image = await previewReference(file).catch(() => undefined);
    if (image) setForm(current => ({ ...(current ?? empty()),image }));
    else setError('无法读取这张图。请选择 16 MB 以内的 PNG、JPEG 或 WebP，过大的图片请先裁剪。');
    setBusy('');
  }
  async function save(item: StudioReference, remove = false) {
    if (busy) return;
    if (!remove && !ReferenceLinkSchema.safeParse(item.link).success) {
      setError('请填写不含用户名和密码的 HTTPS 链接。'); return;
    }
    setError('');
    setBusy(remove ? '正在删除…' : '正在保存…');
    try {
      if (remove) {
        await api.deleteStudioReference(topicId,item);
        queryClient.setQueryData(queryKey,items.filter(row => row.id !== item.id));
        select(selected.filter(id => id !== item.id));
      } else {
        const next = await api.saveStudioReference(topicId,item);
        queryClient.setQueryData(queryKey,item.revision ? items.map(row => row.id === item.id ? next : row) : [next,...items]);
      }
      back();
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能保存更改，请重试。');
    } finally { setBusy(''); }
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (busy || review || confirm || zoomed || (!form && (full || !list.data))) return;
      const file = Array.from(e.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'));
      if (file) { e.preventDefault(); void load(file); }
    }
    document.addEventListener('paste',paste);
    return () => document.removeEventListener('paste',paste);
  });

  if (review) return <ImageReview {...{ topicId,draft,onDraft,onClose,review }} back={() => setReview(undefined)} />;
  const images = items.filter(item => selected.includes(item.id) && item.image);
  const notes = items.flatMap((item,index) => selected.includes(item.id) && (item.keep || item.avoid)
    ? [['参考 ' + (index + 1), item.keep && '只参考' + item.keep, item.avoid && '避开' + item.avoid].filter(Boolean).join(' · ')] : []);
  const appended = [draft,...notes].filter(Boolean).join('\n');
  const invalid = appended.length > 6000;
  const deleting = items.find(row => row.id === confirm);
  const title = form ? form.revision ? '编辑参考' : '添加参考' : zoomed ? zoom.length === 2 ? '并排对照' : '查看参考' : '参考板';
  if (confirm) return <Modal title={deleting ? '删除这条参考？' : '放弃尚未保存的更改？'} initialFocus="#ref-cancel" onClose={close}>
    <div className="modal-body">
      {deleting && <p>已复制到草稿或对话的文字会保留。</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="modal-actions">
      <button className="btn" id="ref-cancel" disabled={!!busy} onClick={close}>取消</button>
      <button className="btn btn-danger" disabled={!!busy} onClick={() => deleting ? void save(deleting,true) : back()}>{busy || (deleting ? '确认删除' : '放弃更改')}</button>
    </div>
  </Modal>;
  return <Modal title={title} onClose={close} width={form ? 560 : zoomed ? 1120 : 880}
    initialFocus={form ? '#ref-link' : zoomed ? '#ref-back' : !list.data || full ? '.modal-close' : '#ref-add'}>
    <div className="modal-body reference-body">
      {form ? <>
        {form.image && <img src={form.image} alt="参考图预览" />}
        <div className="ink-actions">
          <button className="btn" disabled={!!busy} onClick={() => fileInput.current?.click()}>{form.image ? '更换图片' : '选择图片'}</button>
          <input hidden type="file" aria-label="选择参考图" ref={fileInput} accept="image/png,image/jpeg,image/webp" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void load(file);
          }} />
          {form.image && <button className="btn-text" disabled={!!busy} onClick={() => setForm({ ...form,image:undefined })}>移除图片</button>}
          <span className="meta">也可粘贴截图 · 保存最长边 1600 像素以内的副本</span>
        </div>
        <label className="form-field"><span>网页或视频链接</span>
          <input className="input" id="ref-link" value={form.link} maxLength={2048} disabled={!!busy}
            placeholder="https://…　图片和链接至少选一项" onChange={e => setForm({ ...form,link:e.target.value })} /></label>
        <label className="form-field"><span>只参考哪一点</span>
          <textarea className="textarea" rows={2} value={form.keep} maxLength={800} disabled={!!busy}
            placeholder="比如，站台尽头那盏灯的暖色" onChange={e => setForm({ ...form,keep:e.target.value })} /></label>
        <label className="form-field"><span>想避开什么</span>
          <textarea className="textarea" rows={2} value={form.avoid} maxLength={800} disabled={!!busy}
            placeholder="比如，满地的碎玻璃，太像废墟了" onChange={e => setForm({ ...form,avoid:e.target.value })} /></label>
      </> : zoomed ? <div className="reference-grid is-large">
        {items.filter(item => zoom.includes(item.id)).map(item => <article key={item.id}><ReferenceContent item={item} /></article>)}
      </div> : <>
        <div className="ink-actions">
          <button className="btn" id="ref-add" ref={add} disabled={!list.data || full || !!busy} onClick={() => {
            setError(''); setForm(empty());
          }}>添加参考</button>
          <span className="meta">{items.length} / {STUDIO_REFERENCE_LIMIT}　{full ? '已满，可编辑或删除旧参考' : '可以直接粘贴截图，也可以添加图片或链接'}</span>
        </div>
        <p>本话题的分支共用参考板。随本机工作区备份，不参与同步或导出。默认不发送图片。只有在「和 AI 看图」里确认后才会发送。链接仅供复制。</p>
        {list.isPending ? <p role="status">正在读取参考…</p> : list.isError ? <p role="alert">没能读取参考。 <button className="btn-text" onClick={() => void list.refetch()}>重试</button></p>
          : !items.length ? <p className="reference-empty">存下打动你的画面，再慢慢想它好在哪里。</p> :
          <div className="reference-grid">{items.map((item,i) => {
            const checked = selected.includes(item.id);
            return <article key={item.id} data-selected={checked}>
              <div className="ink-actions">
                <label><input type="checkbox" checked={checked} disabled={!checked && selected.length >= 2}
                  onChange={() => select(checked ? selected.filter(id => id !== item.id) : [...selected,item.id])} /> 参考 {i + 1}</label>
                <button className="btn-text" onClick={() => setZoom([item.id])}>放大</button>
                <button className="btn-text" onClick={() => setForm(item)}>编辑</button>
                <button className="btn-text btn-text-danger" onClick={() => setConfirm(item.id)}>删除</button>
              </div>
              <ReferenceContent item={item} />
            </article>;
          })}</div>}
      </>}
    </div>
    {(error || busy) && <div className="hint-bar" role={error ? 'alert' : 'status'}>{error || busy}</div>}
    <div className="modal-actions reference-actions">
      {form ? <>
        <button className="btn" disabled={!!busy} onClick={close}>取消</button>
        <button className="btn btn-primary" disabled={!!busy || (!form.image && !form.link.trim())} onClick={() => void save(form)}>保存参考</button>
      </> : zoomed ? <button className="btn" id="ref-back" onClick={back}>返回参考板</button> : <>
        <span className="meta">{invalid ? '加入后超过 6000 字，请先缩短草稿。' : selected.length && !notes.length ? '先编辑参考，写下想带入的说明。' : '勾选一到两条。加入草稿时只用说明文字。'}</span>
        <button className="btn" disabled={selected.length !== 2 || !!busy} onClick={() => setZoom(selected)}>并排对照</button>
        <button className="btn" disabled={!images.length || selected.length !== images.length || !!busy || !model}
          title={!model ? '请先在话题里选择看图模型' : '勾选一到两条带图片的参考，发送前可预览'}
          onClick={() => model && setReview({ images,target:model })}>和 AI 看图</button>
        <button className="btn btn-primary" disabled={!notes.length || invalid || !!busy} onClick={() => { onDraft(appended); onClose(); }}>说明加入草稿</button>
      </>}
    </div>
  </Modal>;
}
