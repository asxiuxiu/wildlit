import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { expect, it, vi } from 'vitest';
import { topicContext } from '@inkframe/core';
import { STUDIO_REFERENCE_LIMIT } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { listenLocal } from '../src/listen';
import { startTurn } from '../src/services/topics';
import { readScope } from '../src/sync/snapshot';
import { countRows } from '../src/workspace/backup';
import { buildExport } from '../src/workspace/exporter';

it('空构思不伪造对话，初始想法只记录作者原话', async () => {
  const dir = mkdtempSync(join(tmpdir(),'wildlit-world-'));
  const boot = bootstrap(dir);
  try {
    const { repos,token } = boot.ctx;
    const url = 'http://127.0.0.1:' + await listenLocal(boot.server) + '/v1/worlds';
    const post = (body:unknown) => fetch(url,{
      method:'POST', headers:{'X-Inkframe-Token':token,'Content-Type':'application/json'}, body:JSON.stringify(body),
    });
    expect((await post({title:'test',example:'station'})).status).toBe(400);
    expect((await post({title:'test',premise:'   '})).status).toBe(400);
    expect(repos.topics.list()).toHaveLength(0);
    const blank = await post({title:'风的方向'});
    expect(await blank.json()).toMatchObject({ideas:[],turns:[],ties:[]});
    const premise = '风把楼上的收音机吹到了楼下。';
    expect((await post({title:'风里的歌',premise})).status).toBe(200);
    const saved = repos.topics.list().find(topic => topic.title === '风里的歌')!;
    expect(saved).toMatchObject({
      turns:[{message:premise,chat:false,studioNote:true}],
      ideas:[{body:premise,origin:'author',state:'kept',turns:[saved.turns[0]!.id]}],
      ties:[],
    });
    expect(repos.studioReferences.list(saved.id)).toHaveLength(0);
  } finally { boot.close(); rmSync(dir,{recursive:true,force:true}); }
});

it('本地参考只跟随当前话题和备份，保留编辑版本，删除话题会清理', async () => {
  const dir = mkdtempSync(join(tmpdir(),'inkframe-board-'));
  const boot = bootstrap(dir);
  try {
    const { repos, token } = boot.ctx;
    const start = () => startTurn(repos,{ id:randomUUID(),revision:0,turnId:randomUUID(),purpose:'plan',message:'一盏路灯',
      chat:false,branch:'',organize:false,only:false,mode:'follow',sources:[],exclude:[] });
    const topic = start();
    const other = start();
    const base = 'http://127.0.0.1:' + await listenLocal(boot.server) + '/v1/topics/';
    const call = (method:string,path:string,body?:unknown) => fetch(base + path,{
      method, headers:{ 'X-Inkframe-Token':token,'Content-Type':'application/json' }, body:JSON.stringify(body),
    });
    const route = topic.id + '/references';
    const item = { id:randomUUID(),revision:0,link:'https://example.org/old-bridge',keep:'私下参考的桥洞',avoid:'灯光' };
    for (const invalid of [{ link:'' },{ link:'http://example.org/' },{ link:'https://u:p@example.org' },
      { image:'data:image/webp;base64,UklGRfake' }, { image:'https://example.org/image.png' }, { keep:'a'.repeat(801) }]) {
      expect((await call('PUT',route,{ ...item,...invalid })).status).toBe(400);
    }
    const created = await call('PUT',route,item);
    expect(created.status).toBe(200);
    const {createdAt} = await created.json() as {createdAt:string};
    expect(Number.isFinite(Date.parse(createdAt))).toBe(true);
    expect((await call('PUT',route,item)).status).toBe(409);
    expect(await (await call('GET',other.id + '/references')).json()).toEqual([]);
    const changed = { ...item,revision:1,avoid:'木头',createdAt:'1990-01-01T00:00:00.000Z' };
    expect((await call('PUT',route,changed)).status).toBe(200);
    expect((await call('PUT',route,changed)).status).toBe(409);
    expect((await call('DELETE',route + '/' + item.id + '?revision=1')).status).toBe(409);
    expect(await (await call('GET',route)).json()).toEqual([{ ...changed,revision:2,createdAt }]);
    expect(countRows(repos.db).studio_reference).toBe(1);
    const stored = repos.topics.get(topic.id)!;
    for (const result of [stored,topicContext(stored,stored.turns[0]!),buildExport(repos.db,{ appVersion:'test' }),
      readScope(repos.db,{ toKey:new Map(),toLocal:new Map() },null)]) {
      expect(JSON.stringify(result)).not.toContain(item.keep);
    }
    for (let i=1; i<STUDIO_REFERENCE_LIMIT; i++) repos.studioReferences.save(topic.id,{ ...item,id:randomUUID() });
    expect(repos.studioReferences.save(topic.id,{ ...item,id:randomUUID() })).toBeUndefined();
    expect((await call('DELETE',topic.id + '?revision=1&purge=no')).status).toBe(200);
    expect(countRows(repos.db).studio_reference).toBe(0);
    expect((await call('PUT',route,item)).status).toBe(404);
  } finally { boot.close(); rmSync(dir,{ recursive:true,force:true }); }
});

it.each(['openai-chat','anthropic-chat'] as const)('看图只发送已确认版本及说明，拒绝越界和迟到结果 · %s', async protocol => {
  const dir = mkdtempSync(join(tmpdir(),'inkframe-look-'));
  const boot = bootstrap(dir);
  const backend = createInMemoryBackend();
  setSecretsBackend(backend);
  try {
    const { repos,token } = boot.ctx;
    const topic = startTurn(repos,{ id:randomUUID(),revision:0,turnId:randomUUID(),purpose:'collect',message:'私下聊过的事',
      chat:false,branch:'',organize:false,only:false,mode:'follow',sources:[],exclude:[] });
    const origin = 'https://model.invalid';
    repos.sources.insert({ id:'fake',name:'测试',baseUrl:origin,protocol,models:[{ id:'vision',displayName:'看图',contextWindow:null }] });
    await backend.encryptApiKey('fake','fake');
    const add = (keep:string, data:string) => repos.studioReferences.save(topic.id,{
      id:randomUUID(),revision:0,link:'https://example.org/never-send',keep,avoid:'低饱和度',image:'data:image/webp;base64,UklGR' + data,
    })!;
    const a = add('晨雾','AAABBBB');
    const b = add('树影','CCCCDDD');
    add('隐私','EEEFFFF');
    const base = 'http://127.0.0.1:' + await listenLocal(boot.server) + '/v1/topics/';
    const local = globalThis.fetch;
    const network = vi.spyOn(globalThis,'fetch');
    const input = { sourceId:'fake',modelId:'vision',origin,question:'哪些地方一样？',images:[b,a].map(({ id,revision }) => ({ id,revision })) };
    const send = (body:unknown = input, id = topic.id) => local(base + id + '/references/inspect',{
      method:'POST',headers:{ 'X-Inkframe-Token':token,'Content-Type':'application/json' },body:JSON.stringify(body),
    });
    for (const invalid of [{ images:[] },{ images:[input.images[0],input.images[0]] },{ question:'https://example.org/' },
      { origin:'https://invalid.example' }, { images:[{ id:a.id,revision:2 }] },{ images:[a] },{ modelId:'other' }]) {
      expect((await send({ ...input,...invalid })).ok).toBe(false);
    }
    expect((await send(input,randomUUID())).ok).toBe(false);
    expect(network).not.toHaveBeenCalled();
    const success = () => Response.json({ choices:[{ message:{ content:'建议' } }],content:[{ type:'text',text:'建议' }] });
    network.mockResolvedValueOnce(success());
    expect(await (await send()).json()).toEqual({ answer:'建议' });
    const request = String(network.mock.calls[0]![1]?.body);
    expect(request).not.toMatch(/私下聊过的事|never-send|隐私|EEEFFFF/);
    expect(request).toContain('晨雾');
    expect(request).toContain('树影');
    expect(request).toContain('低饱和度');
    expect(request).toContain('哪些地方一样？');
    const parts = JSON.parse(request).messages.at(-1).content;
    expect(parts.slice(0,2)).toEqual([b,a].map(item => protocol === 'openai-chat'
      ? { type:'image_url',image_url:{ url:item.image } }
      : { type:'image',source:{ type:'base64',media_type:'image/webp',data:item.image!.split(',')[1] } }));
    network.mockResolvedValueOnce(new Response('供应商返回的私密报错',{ status:400 }));
    const failed = await send();
    expect(failed.ok).toBe(false);
    expect(await failed.text()).not.toContain('私密报错');
    network.mockImplementationOnce(async () => {
      repos.studioReferences.remove(topic.id,b.id,b.revision);
      return success();
    });
    expect((await send()).status).toBe(409);
    expect(repos.topics.get(topic.id)).toEqual(topic);
  } finally { vi.restoreAllMocks(); setSecretsBackend(null); boot.close(); rmSync(dir,{ recursive:true,force:true }); }
});
