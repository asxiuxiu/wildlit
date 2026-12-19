import type { TopicModelState } from './TopicModel';

export function RecipientLine({model}:{model:TopicModelState['current']}) {
  if (!model?.recipient) return <p className="meta">请先选择可用的对话模型和不含凭据或查询参数的服务地址。</p>;
  return <p className="meta" style={{overflowWrap:'anywhere'}}>当前接收方为 {model.provider} · {model.ref.modelId}<br/>{model.recipient.baseUrl}</p>;
}
