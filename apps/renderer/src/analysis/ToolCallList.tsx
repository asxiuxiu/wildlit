interface ToolCall {
  id: string;
  seq: number;
  tool: string;
  args: unknown;
  result: unknown;
  ok: boolean;
  error: string | null;
  durationMs: number | null;
  at: string;
}

interface ToolCallListProps {
  calls: ToolCall[];
}

export function ToolCallList({ calls }: ToolCallListProps) {
  return (
    <div className="tool-call-list">
      {calls.map((call) => (
        <ToolCallRow key={call.id} call={call} />
      ))}
    </div>
  );
}

function ToolCallRow({ call }: { call: ToolCall }) {
  const time = new Date(call.at).toLocaleTimeString('zh-CN', { hour12: false });
  const summary = getCallSummary(call);

  return (
    <div className={`tool-call-row ${call.ok ? 'ok' : 'error'}`}>
      <span className="call-time">{time}</span>
      <span className="call-tool">{call.tool}</span>
      <span className="call-summary">{summary}</span>
      <span className={`call-result ${call.ok ? 'ok' : 'error'}`}>
        {call.ok ? '成功' : '失败'}
      </span>
    </div>
  );
}

function getCallSummary(call: ToolCall): string {
  const args = call.args as Record<string, unknown>;
  switch (call.tool) {
    case 'list_chapters':
      return '列出章节';
    case 'read_blocks':
      if ('chapter' in args) {
        return `第${args.chapter}章 §${args.from}–§${args.to}`;
      }
      return `Block ${args.blockFrom}–${args.blockTo}`;
    case 'search_book':
      return `搜索「${args.query}」`;
    case 'create_node':
      return `创建节点：${args.title}`;
    case 'create_edge':
      return `连接 ${args.from} → ${args.to}`;
    case 'request_scope_expand':
      return `申请扩大范围：第${(args.chapters as number[]).join('、')}章`;
    case 'conclude':
      return '总结';
    default:
      return call.tool;
  }
}
