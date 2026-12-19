import { setTimeout as delay } from 'node:timers/promises';
import { badRequest } from '../../http';
import { dataUrl, type Frame, type MediaInput } from './input';
import { binary, externalFile, invalidOutput, json, jsonLimit, limits, object, send } from './transport';

function form(input: MediaInput, first?: Frame) {
  const { profile,request } = input;
  const data = new FormData();
  data.set('model',profile.model);
  data.set('prompt',request.prompt);
  if (request.size) data.set('size',request.size);
  if (request.seconds) data.set('seconds',String(request.seconds));
  if (first) {
    const file = new Blob([new Uint8Array(first.bytes)],{ type:first.mime });
    data.set(profile.kind === 'image' ? 'image' : 'input_reference',file,'frame.' + first.mime.split('/')[1]);
  }
  return data;
}

function post(auth: Record<string,string>, data: Record<string,unknown>): RequestInit {
  return { method:'POST',headers:{ ...auth,'Content-Type':'application/json' },body:JSON.stringify(data) };
}

export async function imageModel(input: MediaInput) {
  const { profile,request,auth,signal } = input;
  const { first } = input.frames();
  const base = profile.endpoint.replace(/\/+$/,'') + '/images/';
  const response = first
    ? await send(base + 'edits',{ method:'POST',headers:auth,body:form(input,first) },signal)
    : await send(base + 'generations',post(auth,{ model:profile.model,prompt:request.prompt,size:request.size }),signal);
  const { data } = await json(response,jsonLimit('image'));
  if (!Array.isArray(data)) throw invalidOutput();
  const item = object(data[0]);
  return externalFile(item.b64_json ?? item.url,'image',signal);
}

function arkRequest({ profile,request,auth }: MediaInput, first?: Frame, last?: Frame) {
  const content: object[] = [{ type:'text',text:request.prompt }];
  if (first) content.push({ type:'image_url',image_url:{ url:dataUrl(first) },role:'first_frame' });
  if (last) content.push({ type:'image_url',image_url:{ url:dataUrl(last) },role:'last_frame' });
  return post(auth,{ model:profile.model,content,ratio:request.size,duration:request.seconds });
}

/** 仅提交一次生成任务，随后使用相同来源及任务标识读取状态和结果。 */
export async function videoModel(input: MediaInput) {
  const { profile,auth,signal } = input;
  const { first,last } = input.frames();
  const ark = profile.protocol === 'ark';
  const url = profile.endpoint.replace(/\/+$/,'') + (ark ? '/contents/generations/tasks' : '/videos');
  const create = ark ? arkRequest(input,first,last) : { method:'POST',headers:auth,body:form(input,first) };
  const { id } = await json(await send(url,create,signal));
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(id)) throw invalidOutput();
  const task = url + '/' + id;
  while (true) {
    const state = await json(await send(task,{ headers:auth },signal));
    if (state.id !== undefined && state.id !== id) throw invalidOutput();
    if (ark && state.status === 'succeeded') {
      return externalFile(object(state.content).video_url,'video',signal);
    }
    if (!ark && state.status === 'completed') {
      return binary(await send(task + '/content',{ headers:auth },signal),limits.video);
    }
    if (!['queued','running','in_progress','pending'].includes(String(state.status))) {
      throw badRequest('视频任务未完成，请在服务端查看任务状态和计费情况，再调整参数。');
    }
    await delay(5000,undefined,{ signal });
  }
}
