import { createServer, type Server } from 'node:http';

/**
 * 测试用的 OpenAI 兼容模型：按脚本逐步调用工具，每步之间留出间隔，
 * 让界面能看到节点随真实工具事件逐个出现。只证明工程路径，不代表分析质量。
 */
type Call = { name: string; input: (ids: string[]) => unknown };

const q = (chapter: number, paragraph: number): string => `像有人在数着什么。　　第${chapter}章${chapter === 6 ? '' : ' '}的第${paragraph}段。`;

const SCRIPT: Call[] = [
  { name: 'list_chapters', input: () => ({}) },
  { name: 'read_blocks', input: () => ({ chapter: 1, from: 1, to: 40 }) },
  { name: 'create_node', input: () => ({ type: 'opening_mode', title: '夜色与铁锈味切入', summary: '第一感知是夜色和嘴里的铁锈味，跳过环境交代直接进入身体。', evidence: [{ quote: q(1, 3) }, { quote: q(1, 1) }], attrs: { mode: '危机切入', skipped: ['环境'] } }) },
  { name: 'create_node', input: () => ({ type: 'protagonist_setup', title: '醒来的他', summary: '主角在疼痛与声响中醒来，读者只知道他的身体感受。', evidence: [{ quote: q(1, 5) }], attrs: { appearsAt: '第 1 段', readerKnows: ['刚醒来'], unknown: ['身份'] } }) },
  { name: 'create_node', input: () => ({ type: 'desire_conflict', title: '这条引文不存在', summary: '用来验证证据闸门：引文找不到时不创建节点。', evidence: [{ quote: '这是一段原文里绝对不存在的句子，必须被拒绝' }], attrs: { want: '活下去', obstacle: '未知', stakes: '性命' } }) },
  { name: 'create_node', input: () => ({ type: 'desire_conflict', title: '想弄清骨笼的声响', summary: '他想知道远处骨笼在数什么，声响本身就是威胁。', evidence: [{ quote: q(1, 7) }], attrs: { want: '弄清声响', obstacle: '看不见来源', stakes: '被数到的人会怎样' } }) },
  { name: 'read_blocks', input: () => ({ chapter: 2, from: 1, to: 40 }) },
  { name: 'create_node', input: () => ({ type: 'first_conflict', title: '骨笼里的东西逼近', summary: '第二章开头声响靠近，冲突由外部触发并逐段升级。', evidence: [{ quote: q(2, 2) }, { quote: q(2, 4) }], attrs: { opponent: '骨笼', trigger: '声响靠近', escalation: '逐段逼近' } }) },
  { name: 'create_node', input: () => ({ type: 'info_delivery', title: '世界规则藏在声响里', summary: '规则没有停下来讲解，而是通过重复的声响逐步透露。', evidence: [{ quote: q(1, 9) }], attrs: { what: ['骨笼', '计数'], embeddedIn: '动作', disrupted: false } }) },
  { name: 'create_node', input: () => ({ type: 'expectation', title: '被数到的会是谁', summary: '计数形成期待：读者想知道数到最后会发生什么。', evidence: [{ quote: q(2, 6) }], attrs: { readerWantsToKnow: '数到最后会怎样', formedAt: '第 1 章', strength: 'strong' } }) },
  { name: 'create_node', input: () => ({ type: 'chapter_hook', title: '第一章末的计数未停', summary: '章末声响仍在继续，留下一个没有回答的问题。', evidence: [{ quote: q(1, 13) }], attrs: { chapter: 1, hookType: '悬念', pull: '计数还没结束' } }) },
  { name: 'create_edge', input: (ids) => ({ from: ids[0], to: ids[1], type: 'follows', note: '切入后立刻建立主角', evidence: [] }) },
  { name: 'create_edge', input: (ids) => ({ from: ids[2], to: ids[3], type: 'escalates', note: '欲望被冲突放大', evidence: [] }) },
  { name: 'create_edge', input: (ids) => ({ from: ids[4], to: ids[5], type: 'foreshadows', note: '规则铺垫期待', evidence: [] }) },
  { name: 'create_edge', input: (ids) => ({ from: ids[6], to: ids[5], type: 'reinforces', note: '章末钩子强化期待', evidence: [] }) },
  { name: 'conclude', input: () => ({ summary: '以身体感知切入，用不停的计数把期待推到章末。' }) },
];

const ASK: Call[] = [
  { name: 'read_blocks', input: () => ({ chapter: 1, from: 1, to: 40 }) },
  { name: 'create_node', input: () => ({
    title: '骨笼是远处发出轻响的东西',
    summary: '他醒来时只听见一下一下的响声，像有人在数数。这一段没有写出骨笼的样子，也没说里面装着什么。仅凭这个名字，还不能确定它是不是用骨头做的笼子。',
    evidence: [{ quote: `远处传来骨笼的轻响，一下，又一下，${q(1, 3)}` }],
  }) },
  { name: 'conclude', input: () => ({ summary: '这一段只交代了骨笼的声音。' }) },
];

const HUMANITY: Call[] = [
  { name: 'list_chapters', input: () => ({}) },
  { name: 'read_blocks', input: () => ({ chapter: 1, from: 1, to: 40 }) },
  ...['inner_tension', 'bond'].map((type, i): Call => ({ name: 'create_node', input: () => ({
    type, title: i ? '远处的声音拉开距离' : '听声时的迟疑', summary: '他先留意远处的动静，迟迟没有开口。',
    evidence: [{ quote: q(1, 3 + i) }], attrs: { observation: '他听见骨笼轻响。', interpretation: '他也许在等别人。', alternative: '也可能只是在辨认方位。', inquiry: '什么情况下你会先听一会儿？', transfer: '换个处境，沉默能保护谁？' },
  }) })),
  { name: 'conclude', input: () => ({ summary: '声音带来不同解读。' }) },
];

const ATMOSPHERE: Call[] = [
  { name: 'read_blocks', input: () => ({ chapter: 1, from: 1, to: 40 }) },
  { name: 'create_node', input: () => ({ type: 'atmosphere_mechanism', title: '声音勾出夜行场合', summary: '角色听见远处的声响，让读者从行动感知这个地方。', evidence: [{ quote: q(1, 2) }], attrs: { scene: '夜行', signal: '远处有人活动', technique: '通过可辨的声音暗示环境', transfer: '让人物对场所里的声音作出反应' } }) },
  ...['骨笼', '夜色'].map((term): Call => ({ name: 'create_node', input: () => ({ type: 'language_example', title: term, summary: '这处语料帮助读者辨别夜行场合。', evidence: [{ quote: term === '骨笼' ? `远处传来骨笼的轻响，一下，又一下，${q(1, 3)}` : `${q(1, 4)}夜色像一层浸了油的布` }], attrs: { term, category: term === '骨笼' ? '器物' : '场所', context: '角色在夜行途中听见并观察周围', usage: '通过物件和感官写场所' } }) })),
  { name: 'create_edge', input: ([to, from]) => ({ from, to, type: 'signals', note: '物件用声音写出场所，骨笼的响动暗示远处有人活动', evidence: [] }) },
  { name: 'conclude', input: () => ({ summary: '环境由角色的感官带出。' }) },
];

function outlineScript(from: number, to: number): Call[] {
  const steps: Call[] = [];
  for (let chapter = from; chapter <= to; chapter += 1) {
    steps.push(
      { name: 'read_blocks', input: () => ({ chapter, from: 1, to: 40 }) },
      { name: 'create_node', input: () => ({ type: 'chapter_outline', title: `第 ${chapter} 章推动了夜行`, summary: '这一章让夜行的局势进一步发生了变化。', evidence: [{ quote: q(chapter, 3) }], attrs: { chapter, role: '推动旅程', beats: ['赶路', '留意声响'], endState: '继续前行' } }) },
    );
  }
  return [...steps, { name: 'conclude', input: () => ({ summary: '逐章记录了旅程的变化。' }) }];
}

export const DISCUSS_REPLY = ['你说的', '「失控」', '更贴原文。', `原文写 [[${q(1, 3)}]]，`, '这句', '先于', '任何疼痛描写；', '而 [[他从来没有说过这样一句话]] ', '只是我的转述，', '不能当证据。'];

/** 练习反馈：一条结构观察、一条主观效果、一条示范正文（必须被防代写扫描丢弃）、一条需要自己判断 */
export const FEEDBACK_REPLY = JSON.stringify({
  structural: [{ target: 'field:expectation', observation: '章末期待写的是「谁在数数」，但开篇第一段没有出现任何声响，期待缺少前面的铺垫。', evidence: '「是谁在数数」', confidence: 'medium' }],
  subjective: [
    { target: 'field:opening', observation: '第一句直接落在身体感受上，进入很快。', note: '取决于读者是否接受没有交代的开场。' },
    { target: 'field:hook', observation: '可以改成：「雨下了整整一夜他在泥水里醒来手脚都被冻得发僵远处传来铁链拖地的声音一声接着一声越来越近他知道自己必须在天亮之前离开这里」', note: '示范' },
  ],
  gaps: ['首个冲突还没写，无法判断冲突是否升级'],
});

/** 方法建议：只进草稿区 */
export const METHOD_REPLY = JSON.stringify({ name: '计数期待', claim: '让一个持续的声响承担期待，读者会一直等它停下。', appliesWhen: '开篇需要快速建立悬念', notWhen: '声响和主线无关，只是氛围', uncertainty: '只来自一本书的前两章' });

export interface FakeModel {
  baseUrl: string;
  close: () => Promise<void>;
}

export async function startFakeModel(stepDelayMs = 350, streamDelayMs = 90): Promise<FakeModel> {
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
        return;
      }
      const parsed = JSON.parse(body || '{}') as { messages?: Array<{ role: string; content?: unknown }>; stream?: boolean };
      const messages = parsed.messages ?? [];
      const system = typeof messages[0]?.content === 'string' ? messages[0].content : '';
      if (system.includes('【墨构·')) {
        const last = String(messages.at(-1)?.content);
        const text = system.includes('【墨构·整理】') ? (JSON.parse(last) as { message:string }).message : last;
        const content = system.includes('【墨构·整理】') ? JSON.stringify({
          ideas: text.includes('两种解释') ? [{ kind:'possibility', body:'他在等一个约定', branch:'约定' },{ kind:'possibility',body:'他害怕回去',branch:'逃避' }] :
            [{ kind:'quote',body:text },{ kind:'question',body:'他想得到什么？' }],
          ties:[{ from:'1',to:'0',type:text.includes('两种解释') ? 'other':'from',note:'同一个动作允许不同动机' }],
        }) : text.includes('别分析') ? '好，先陪你坐一会儿。' : '你还记得他先看了一眼。';
        res.writeHead(200, { 'Content-Type':'application/json' });
        res.end(JSON.stringify({ choices:[{ message:{ role:'assistant', content } }] }));
        return;
      }
      if (system.includes('与作者细读作品')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: body.includes('模拟中断') ? '' : '他也可能在保护自己的孩子。如果两人独处，他还会这样称呼对方吗？' } }] }));
        return;
      }
      if (system.includes('整理可复用的写作方法')) {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: METHOD_REPLY } }], usage: { prompt_tokens: 600, completion_tokens: 120 } }));
        }, Math.max(400, stepDelayMs));
        return;
      }
      if (system.includes('写作练习的反馈者')) {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: FEEDBACK_REPLY } }], usage: { prompt_tokens: 900, completion_tokens: 300 } }));
        }, Math.max(600, stepDelayMs));
        return;
      }
      // 讨论：流式文字回复，一条真实引文 + 一条原文里没有的引文（验证降级为「未定位」）
      if (parsed.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const pieces = system.includes('你是审读者') && messages.length === 2 && !body.includes('私密书名')
          ? [JSON.stringify({ sentence: 2, prompt: 1 })]
          : system.includes('局部剧情阶段')
          ? [JSON.stringify({ title: '夜行的压力上升', summary: '前两章把远处的声响逐步带到人物面前。', turningPoints: [{ kind: '加压', finding: '第一章建立威胁，第二章声响进一步逼近。', chapters: [1, 2] }], openQuestions: ['后文何时兑现期待？'] })]
          : system.includes('接着读者的原问题')
          ? ['还有声音的节奏。', `原文说 [[远处传来骨笼的轻响，一下，又一下，${q(1, 3)}]]。`, '“像”表明这是听者的感觉，还不能断定真有人在数。']
          : [...DISCUSS_REPLY];
        const timer = setInterval(() => {
          const piece = pieces.shift();
          if (piece === undefined || res.destroyed) {
            clearInterval(timer);
            if (!res.destroyed) res.end('data: [DONE]\n\n');
            return;
          }
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        }, streamDelayMs);
        res.on('close', () => clearInterval(timer));
        return;
      }
      const ids: string[] = [];
      for (const message of messages) {
        if (message.role !== 'tool' || typeof message.content !== 'string') continue;
        try {
          const result = JSON.parse(message.content) as { nodeId?: string };
          if (result.nodeId) ids.push(result.nodeId);
        } catch { /* 非 JSON 结果 */ }
      }
      const step = messages.filter((message) => message.role === 'assistant').length;
      const lens = messages.find((message) => typeof message.content === 'string' && message.content.startsWith('镜头：'))?.content;
      const range = messages.find((message) => typeof message.content === 'string' && message.content.includes('本次范围'))?.content;
      const chapters = typeof range === 'string' ? /第 (\d+)–(\d+) 章/.exec(range) : null;
      const script = typeof lens === 'string' && lens.startsWith('镜头：章纲速览') && chapters ? outlineScript(Number(chapters[1]), Number(chapters[2]))
        : typeof lens === 'string' && lens.startsWith('镜头：自由提问') ? ASK
        : typeof lens === 'string' && lens.startsWith('镜头：时代感与语料') ? ATMOSPHERE : typeof lens === 'string' && lens.startsWith('镜头：人性与关系') ? HUMANITY : SCRIPT;
      const call = script[Math.min(step, script.length - 1)]!;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: `call_${step}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input(ids)) } }] } }],
          usage: { prompt_tokens: 1200, completion_tokens: 180 },
        }));
      }, stepDelayMs);
    });
  });
  // 本地服务用 Node 的 fetch 调它：避开 fetch 禁用的端口
  const { listenLocal } = await import('../packages/server/src/listen');
  const port = await listenLocal(server);
  return { baseUrl: `http://127.0.0.1:${port}/v1`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
