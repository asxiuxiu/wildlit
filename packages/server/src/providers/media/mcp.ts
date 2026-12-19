import { badRequest } from '../../http';
import { dataUrl, type MediaInput } from './input';
import { externalFile, invalidOutput, json, jsonLimit, object, parts, send } from './transport';

const versions = ['2025-11-25','2025-06-18','2025-03-26'];

/** Streamable HTTP 可在 SSE 中先发进度通知，收到本次调用的响应即可断流。 */
async function rpcResult(response: Response, id: number, max: number) {
  function result(data: Record<string,unknown>) {
    if (data.jsonrpc !== '2.0' || data.id !== id || data.error || !data.result) {
      throw badRequest('MCP 未完成请求，请检查服务地址、工具名和参数映射。');
    }
    return object(data.result);
  }
  if (!response.headers.get('content-type')?.includes('text/event-stream')) return result(await json(response,max));

  // 按 LF 切分字节，避免较大图片逐包重扫和解码 UTF-8 时截断字符。
  let line: Uint8Array[] = [];
  let fields: string[] = [];
  for await (const packet of parts(response,max)) {
    let start = 0;
    for (let end=packet.indexOf(10); end >= 0; end=packet.indexOf(10,start)) {
      line.push(packet.subarray(start,end));
      const value = Buffer.concat(line).toString('utf8').replace(/\r$/,'');
      line = [];
      start = end + 1;
      if (value.startsWith('data:')) fields.push(value.slice(5).trimStart());
      if (!value && fields.length) {
        const data = fields.join('\n');
        fields = [];
        if (!data) continue;
        const message = object(JSON.parse(data));
        if (message.id === id && !message.method) return result(message);
      }
    }
    if (start < packet.length) line.push(packet.subarray(start));
  }
  throw invalidOutput();
}

function fileFrom(data: Record<string,unknown>) {
  return data.b64_json ?? data.data ?? data.video_url ?? data.image_url ?? data.url;
}

function output(result: Record<string,unknown>) {
  if (result.isError) throw badRequest('MCP 工具未生成结果，请核对参数名、模型和参考图要求。');
  const structured = fileFrom(object(result.structuredContent));
  if (typeof structured === 'string') return structured;
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      const part = object(item);
      if (part.type === 'image') return part.data;
      if (part.type === 'resource' && object(part.resource).blob) return object(part.resource).blob;
      if (part.type === 'resource_link' && typeof part.uri === 'string' && part.uri.startsWith('https://')) return part.uri;
      if (part.type === 'text' && typeof part.text === 'string') {
        const text = part.text.trim();
        if (/^(?:https:\/\/|data:(?:video|image)\/)/.test(text)) return text;
        if (text.startsWith('{')) {
          try {
            const file = fileFrom(object(JSON.parse(text)));
            if (typeof file === 'string') return file;
          } catch { /* 其他描述文字不作为文件 */ }
        }
      }
    }
  }
  throw invalidOutput();
}

export async function callMediaTool({ profile,request,signal,auth,frames }: MediaInput) {
  const headers: Record<string,string> = { ...auth,'Content-Type':'application/json',Accept:'application/json, text/event-stream' };
  function rpc(method: string, id?: number, params?: Record<string,unknown>, stop = signal) {
    return send(profile.endpoint,{ headers:{ ...headers },method:'POST',body:JSON.stringify({ jsonrpc:'2.0',method,id,params }) },stop);
  }
  const response = await rpc('initialize',1,{
    protocolVersion:versions[0], capabilities:{}, clientInfo:{ name:'wildlit',version:'1.0.0' },
  });
  const session = response.headers.get('mcp-session-id');
  const init = await rpcResult(response,1,1024 * 1024);
  if (typeof init.protocolVersion !== 'string' || !versions.includes(init.protocolVersion)) {
    throw badRequest('请使用支持 Streamable HTTP 的 MCP 服务，检查协议版本。');
  }
  headers['MCP-Protocol-Version'] = init.protocolVersion;
  if (session) headers['Mcp-Session-Id'] = session;
  try {
    const ready = await rpc('notifications/initialized');
    await ready.body?.cancel();
    const { first,last } = frames();
    const args: Record<string,unknown> = { [profile.promptKey]:request.prompt };
    if (profile.model) args[profile.modelKey ?? 'model'] = profile.model;
    if (profile.firstKey && first) args[profile.firstKey] = dataUrl(first);
    if (profile.lastKey && last) args[profile.lastKey] = dataUrl(last);
    if (profile.sizeKey && request.size) args[profile.sizeKey] = request.size;
    if (profile.secondsKey && request.seconds) args[profile.secondsKey] = request.seconds;
    let result;
    try {
      const call = await rpc('tools/call',2,{ name:profile.tool,arguments:args });
      result = await rpcResult(call,2,jsonLimit(profile.kind));
    } catch (error) {
      if (signal.aborted) {
        await rpc('notifications/cancelled',undefined,{ requestId:2 },AbortSignal.timeout(2000))
          .then(res => res.body?.cancel()).catch(() => {});
      }
      throw error;
    }
    return await externalFile(output(result),profile.kind,signal);
  } finally {
    if (session) {
      await send(profile.endpoint,{ headers,method:'DELETE' },AbortSignal.timeout(2000))
        .then(res => res.body?.cancel()).catch(() => {});
    }
  }
}
