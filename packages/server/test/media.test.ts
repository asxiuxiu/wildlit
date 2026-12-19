import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { MediaAsset, SaveMediaProfile } from '@inkframe/shared';
import { listenLocal } from '../src/listen';
import { bootstrap } from '../src/main';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { generateMedia } from '../src/services/media';
import { changeTopic, startTurn } from '../src/services/topics';
import { readScope } from '../src/sync/snapshot';
import { countRows, createBackup } from '../src/workspace/backup';
import { buildExport } from '../src/workspace/exporter';
import { readZip } from '../src/workspace/zip';

const { get } = vi.hoisted(() => ({ get:vi.fn() }));
vi.mock('node:https',() => ({ get }));

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const mp4Header = Buffer.from('000000206674797069736F6D0000020069736F6D69736F32617663316D703431','hex');
const prompt = '无人灯塔，黎明前下过雨';
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  get.mockReset();
  setSecretsBackend(null);
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function fixture() {
  const root = mkdtempSync(join(tmpdir(),'wildlit-media-'));
  cleanups.push(() => rmSync(root,{ recursive:true,force:true }));
  const backend = createInMemoryBackend();
  setSecretsBackend(backend);
  const boot = bootstrap(join(root,'workspace'));
  cleanups.push(() => { boot.server.closeAllConnections(); boot.close(); });
  const { ctx } = boot;
  const { repos,token } = ctx;
  const start = () => startTurn(repos,{ id:randomUUID(),revision:0,turnId:randomUUID(),purpose:'plan',message:'保密的故事走向',
    chat:false,branch:'',organize:false,only:false,mode:'follow',sources:[],exclude:[] });
  const topic = start();
  const other = start();
  const base = 'http://127.0.0.1:' + await listenLocal(boot.server);
  const local = globalThis.fetch;
  const network = vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('没有注册的外部请求'));
  const call = (method:string,path:string,body?:unknown) => local(base + '/v1/' + path,{
    method,headers:{ 'X-Inkframe-Token':token,'Content-Type':'application/json' },body:JSON.stringify(body),
  });
  const path = 'topics/' + topic.id + '/media';
  const save = async (fields:Partial<SaveMediaProfile> = {}) => {
    const config:SaveMediaProfile = {
      id:randomUUID(),revision:0,protocol:'openai',kind:'image',model:'paint',name:'绘图',endpoint:'https://example.invalid/v1',
      tool:'',promptKey:'prompt',...fields,
    };
    const result = await call('PUT','media-profiles',config);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ id:config.id,revision:1,hasKey:!!config.apiKey });
    return { profileId:config.id,revision:1,prompt };
  };
  return { ctx,repos,topic,other,base,local,network,path,call,save,backend };
}

it('影像来源独立配置，密钥走系统安全存储，地址变动需重新确认，不泄露上游错误', async () => {
  const { repos,base,local,call,network,path,backend } = await fixture();
  const encrypted = vi.spyOn(backend,'encryptApiKey');
  const profile = { id:randomUUID(),revision:0,protocol:'mcp',kind:'video',model:'',name:'本机动画',promptKey:'text',
    tool:'clip',endpoint:'http://127.0.0.1:8080/mcp' };
  const secret = 'synthetic-credential';
  for (const invalid of [{ endpoint:'http://example.org' }, { endpoint:'file:///tmp/x' },
    { endpoint:'https://example.org/?key=' + secret },{ endpoint:'https://u:p@example.org' }, { tool:'' }, { firstKey:'text' }]) {
    const res = await call('PUT','media-profiles',{ ...profile,...invalid,apiKey:secret });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(secret);
  }
  expect(encrypted).not.toHaveBeenCalled();
  const created = await call('PUT','media-profiles',{ ...profile,apiKey:secret });
  expect(await created.json()).toEqual({ ...profile,revision:1,hasKey:true });
  const [ref] = encrypted.mock.calls[0]!;
  expect(repos.settings.getAll().mediaProfiles).not.toContain(secret);
  expect(await (await call('GET','media-profiles')).text()).not.toContain(secret);
  expect((await local(base + '/v1/media-profiles')).status).toBe(401);
  const next = { ...profile,revision:1,endpoint:'https://elsewhere.invalid/mcp' };
  expect((await call('PUT','media-profiles',next)).status).toBe(400);
  expect((await call('DELETE','media-profiles/' + profile.id + '?revision=2')).status).toBe(409);
  expect(network).not.toHaveBeenCalled();
  const input = { profileId:profile.id,revision:1,prompt };
  network.mockResolvedValueOnce(new Response(secret,{ status:401 }));
  const failed = await call('POST',path,input);
  expect(failed.ok).toBe(false);
  expect(await failed.text()).not.toContain(secret);
  expect(network.mock.calls[0]![1]?.headers).toMatchObject({ Authorization:'Bearer ' + secret });
  expect((await call('PUT','media-profiles',{ ...next,apiKey:null })).ok).toBe(true);
  expect(await backend.hasApiKey(ref)).toEqual({ maskedKey:null });
  expect((await call('POST',path,input)).status).toBe(409);
  expect((await call('DELETE','media-profiles/' + profile.id + '?revision=2')).ok).toBe(true);
  expect(await (await call('GET','media-profiles')).json()).toEqual([]);
  expect(network).toHaveBeenCalledTimes(1);
});

it('影像关联只在本机保存，拒绝跨话题、跨路径或生成期间已经修改的材料', async () => {
  const {topic,other,repos,network,call,save,path} = await fixture();
  const branch = '玻璃屋顶';
  const idea = topic.ideas[0]!;
  const input = {...await save(),branch,fromIdeas:[idea.id]};
  expect((await call('POST',path,input)).status).toBe(409);
  const next = changeTopic(repos,topic.id,topic.revision,{op:'change',id:idea.id,branch});
  expect((await call('POST',path,{...input,branch:''})).status).toBe(409);
  expect((await call('POST',path,{...input,fromIdeas:[other.ideas[0]!.id]})).status).toBe(409);
  expect(network).not.toHaveBeenCalled();
  const response = () => Response.json({data:[{b64_json:png}]});
  network.mockResolvedValueOnce(response());
  const success = await call('POST',path,input);
  expect(success.status).toBe(200);
  expect(await success.json()).toMatchObject({branch,fromIdeas:[idea.id]});
  expect(JSON.parse(String(network.mock.calls[0]![1]?.body))).toEqual({prompt,model:'paint'});
  network.mockImplementationOnce(async () => {
    changeTopic(repos,topic.id,next.revision,{op:'change',id:idea.id,body:'车站已被拆掉'});
    return response();
  });
  expect((await call('POST',path,input)).status).toBe(409);
  expect(repos.media.list(topic.id)).toHaveLength(1);
});

it('生成与编辑图片、按世界取回和移除，内容随备份但与导出、同步、聊天隔离', async () => {
  const { ctx,path,repos,call,save,topic,other,network } = await fixture();
  const input = await save();
  const response = () => Response.json({ data:[{ b64_json:png }] });
  network.mockResolvedValueOnce(response());
  const created = await call('POST',path,{ ...input,size:'1024x1024' });
  expect(created.status).toBe(200);
  const asset = await created.json() as MediaAsset;
  expect(asset).toMatchObject({ ...input,topicId:topic.id,kind:'image',mime:'image/png',bytes:Buffer.from(png,'base64').length });
  const [url,init] = network.mock.calls[0]!;
  expect(url).toBe('https://example.invalid/v1/images/generations');
  expect(JSON.parse(String(init!.body))).toEqual({ prompt,model:'paint',size:'1024x1024' });
  expect(init?.redirect).toBe('error');
  expect(await (await call('GET',path)).json()).toEqual([asset]);
  const raw = await call('GET',path + '/' + asset.id);
  expect(raw.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await raw.arrayBuffer()).toString('base64')).toBe(png);
  expect(countRows(repos.db).media_asset).toBe(1);
  const backup = await createBackup(repos.db,ctx);
  const copy = readZip(readFileSync(backup.path)).get('workspace.db')!;
  expect(copy.includes(prompt)).toBe(true);
  expect(copy.includes('example.invalid')).toBe(false);
  for (const result of [repos.topics.get(topic.id),buildExport(repos.db,{ appVersion:'test' }),
    readScope(repos.db,{ toKey:new Map(),toLocal:new Map() },null)]) {
    expect(JSON.stringify(result)).not.toContain(prompt);
  }
  const target = 'topics/' + other.id + '/media';
  const edit = { ...input,first:{ assetId:asset.id } };
  expect((await call('GET',target + '/' + asset.id)).status).toBe(404);
  expect((await call('DELETE',target + '/' + asset.id)).status).toBe(404);
  expect((await call('POST',target,edit)).status).toBe(409);
  expect(network).toHaveBeenCalledTimes(1);
  network.mockResolvedValueOnce(response());
  expect((await call('POST',path,edit)).status).toBe(200);
  expect(network.mock.calls[1]![0]).toBe('https://example.invalid/v1/images/edits');
  const form = network.mock.calls[1]![1]!.body as FormData;
  expect(form.get('prompt')).toBe(prompt);
  expect((form.get('image') as Blob).type).toBe('image/png');
  expect((await call('DELETE',path + '/' + asset.id)).status).toBe(200);
  expect((await call('POST',path,edit)).status).toBe(409);
  expect((await call('DELETE','topics/' + topic.id + '?revision=1&purge=no')).status).toBe(200);
  expect(countRows(repos.db).media_asset).toBe(0);
});

it('HTTP MCP 协商、会话、SSE、参数映射，只发送确认的两张图，不发送参考链接或聊天', async () => {
  const { path,call,save,topic,repos,network } = await fixture();
  const input = await save({ kind:'video',protocol:'mcp',tool:'animate',promptKey:'story',model:'film',modelKey:'model_id',
    firstKey:'start',lastKey:'end',secondsKey:'duration',sizeKey:'ratio' });
  const add = (body:string) => repos.studioReferences.save(topic.id,{
    id:randomUUID(),revision:0,link:'https://example.org/private',keep:'私密',avoid:'',image:'data:image/webp;base64,UklGR' + body,
  })!;
  const a = add('ABC');
  const b = add('EFG');
  const req = { ...input,first:{ referenceId:a.id,revision:1 },last:{ referenceId:b.id,revision:1 },seconds:5,size:'16:9' };
  expect((await call('POST',path,{ ...req,first:{ referenceId:a.id,revision:2 } })).status).toBe(409);
  expect(network).not.toHaveBeenCalled();
  const reply = { jsonrpc:'2.0',id:2,result:{ structuredContent:{ data:mp4Header.toString('base64') } } };
  const sse = 'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n' + 'data: ' + JSON.stringify(reply) + '\n\n';
  network.mockResolvedValueOnce(Response.json({ jsonrpc:'2.0',id:1,result:{ protocolVersion:'2025-06-18' } },{ headers:{ 'Mcp-Session-Id':'session1' } }))
    .mockResolvedValueOnce(new Response(null,{ status:202 }))
    .mockResolvedValueOnce(new Response(sse,{ headers:{ 'Content-Type':'text/event-stream' } }))
    .mockResolvedValueOnce(new Response(null,{ status:204 }));
  const result = await call('POST',path,req);
  expect(await result.json()).toMatchObject({ kind:'video',mime:'video/mp4',...req });
  const calls = network.mock.calls.map(([,init]) => init!);
  expect(calls.map(c => c.method)).toEqual(['POST','POST','POST','DELETE']);
  expect(JSON.parse(String(calls[0]!.body)).method).toBe('initialize');
  expect(JSON.parse(String(calls[1]!.body)).method).toBe('notifications/initialized');
  expect(calls[2]!.headers).toMatchObject({ 'Mcp-Session-Id':'session1','MCP-Protocol-Version':'2025-06-18' });
  expect(JSON.parse(String(calls[2]!.body))).toEqual({ jsonrpc:'2.0',method:'tools/call',id:2,params:{
    name:'animate',arguments:{ story:prompt,start:a.image,end:b.image,model_id:'film',duration:5,ratio:'16:9' },
  } });
});

it('方舟使用首尾帧、比例及秒数，兼容视频接口仅用首帧，任务标识由本地校验', async () => {
  const { path,call,save,topic,repos,network } = await fixture();
  const ark = await save({ kind:'video',protocol:'ark',model:'ark-model' });
  const model = await save({ kind:'video',model:'compatible' });
  const image = 'data:image/webp;base64,UklGRABC';
  const pic = repos.studioReferences.save(topic.id,{ id:randomUUID(),revision:0,link:'',keep:'',avoid:'',image })!;
  const first = { referenceId:pic.id,revision:1 };
  const id = 'task_1';
  const create = () => Response.json({ id });
  expect((await call('POST',path,{ ...ark,last:first })).ok).toBe(false);
  expect((await call('POST',path,{ ...model,first,last:first })).ok).toBe(false);
  expect(network).not.toHaveBeenCalled();
  network.mockResolvedValueOnce(create()).mockResolvedValueOnce(Response.json({ id,status:'succeeded',content:{
    video_url:'data:video/mp4;base64,' + mp4Header.toString('base64'),
  } }));
  expect((await call('POST',path,{ ...ark,first,last:first,size:'16:9',seconds:5 })).ok).toBe(true);
  expect(JSON.parse(String(network.mock.calls[0]![1]?.body))).toEqual({
    model:'ark-model',ratio:'16:9',duration:5,content:[{ type:'text',text:prompt },
      { type:'image_url',image_url:{ url:image },role:'first_frame' },{ type:'image_url',image_url:{ url:image },role:'last_frame' }],
  });
  network.mockResolvedValueOnce(create()).mockResolvedValueOnce(Response.json({ id,status:'completed' }))
    .mockResolvedValueOnce(new Response(mp4Header));
  const result = await call('POST',path,{ ...model,first,seconds:4,size:'1280x720' });
  expect(await result.json()).toMatchObject({ kind:'video',mime:'video/mp4' });
  const form = network.mock.calls[2]![1]!.body as FormData;
  expect(form.get('seconds')).toBe('4');
  expect((form.get('input_reference') as Blob).type).toBe('image/webp');
  expect(network.mock.calls.map(([url]) => String(url).split('/v1/')[1])).toEqual([
    'contents/generations/tasks','contents/generations/tasks/' + id,'videos','videos/' + id,'videos/' + id + '/content',
  ]);
  network.mockResolvedValueOnce(Response.json({ id:'../secret' }));
  expect((await call('POST',path,model)).ok).toBe(false);
  expect(network).toHaveBeenCalledTimes(6);
});

it('拒收非媒体、过大响应、内网与本机下载链接、已取消任务和过期附件结果', async () => {
  const { path,call,save,topic,repos,network } = await fixture();
  const input = await save();
  const bad = [
    Response.json({ data:[{ b64_json:Buffer.from('<script>alert()</script>').toString('base64') }] }),
    Response.json({ data:[{ url:'file:///tmp/picture.png' }] }),
    Response.json({ data:[{ url:'https://127.0.0.1/secret' }] }),
    Response.json({ data:[{ url:'https://192.168.0.5/secret' }] }),
    Response.json({ data:[{ b64_json:png }] },{ headers:{ 'Content-Length':String(512 * 1024 * 1024) } }),
  ];
  for (const response of bad) {
    network.mockResolvedValueOnce(response);
    expect((await call('POST',path,input)).ok).toBe(false);
  }
  const controller = new AbortController();
  network.mockImplementationOnce(async () => {
    controller.abort();
    return Response.json({ data:[{ b64_json:png }] });
  });
  await expect(generateMedia(repos,topic.id,input,controller.signal)).rejects.toThrow('停止等待');
  const ref = repos.studioReferences.save(topic.id,{
    id:randomUUID(),revision:0,link:'',keep:'',avoid:'',image:'data:image/webp;base64,UklGRABC',
  })!;
  network.mockImplementationOnce(async () => {
    repos.studioReferences.remove(topic.id,ref.id,ref.revision);
    return Response.json({ data:[{ b64_json:png }] });
  });
  expect((await call('POST',path,{ ...input,first:{ referenceId:ref.id,revision:1 } })).status).toBe(409);
  expect(repos.media.list(topic.id)).toEqual([]);
});

it('下载签名结果使用独立的公网连接，无密钥，不跟随重定向，也不保留临时地址', async () => {
  const { path,call,save,network } = await fixture();
  const input = await save({ apiKey:'synthetic-credential' });
  const url = 'https://asset.example.org/files/story?ticket=temporary';
  const outcome = () => Response.json({ data:[{ url }] });
  const reply = (statusCode:number,headers:Record<string,string>) => get.mockImplementationOnce((_url,_options,resolve) => {
    const res = Object.assign(Readable.from([Buffer.from(png,'base64')]),{ statusCode,headers });
    queueMicrotask(() => resolve(res));
    return new EventEmitter();
  });
  network.mockResolvedValueOnce(outcome()).mockResolvedValueOnce(outcome());
  reply(302,{ location:'https://somewhere.example.org/' });
  expect((await call('POST',path,input)).ok).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
  reply(200,{});
  const result = await call('POST',path,input);
  expect(result.status).toBe(200);
  expect(await result.text()).not.toContain('temporary');
  const [target,options] = get.mock.calls[1]!;
  expect(String(target)).toBe(url);
  expect(options).toEqual({ signal:expect.any(AbortSignal),agent:false,lookup:expect.any(Function) });
  expect(await (await call('GET',path)).text()).not.toContain(url);
});
