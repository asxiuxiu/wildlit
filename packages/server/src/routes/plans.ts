import { PlanContentSchema } from '@inkframe/shared';
import { z } from 'zod';
import type { AppContext } from '../context';
import { badRequest, HttpError, notFound } from '../http';
import { streamChat } from '../providers/stream';
import type { Router } from '../router';
import { decryptApiKey } from '../secrets';
import { discussionModel } from '../services/discussion';

const SavePlan = z.object({ revision: z.number().int().positive(), content: PlanContentSchema });
const Advice = z.object({ cardId: z.string().uuid(), question: z.string().trim().min(2).max(1200) });

export function registerPlanRoutes(router: Router, { repos }: AppContext): void {
  router.get('/v1/plans', () => repos.plans.list());
  router.post('/v1/plans', (request) => repos.plans.save(PlanContentSchema.parse(request.body))!);
  router.get('/v1/plans/:id', (request) => {
    const revision = request.url.searchParams.get('revision');
    const value = revision ? z.coerce.number().int().positive().parse(revision) : undefined;
    const plan = repos.plans.get(request.params.id!, value);
    if (!plan) throw notFound('没有找到这份构思');
    return plan;
  });
  router.put('/v1/plans/:id', (request) => {
    const { revision, content } = SavePlan.parse(request.body);
    const saved = repos.plans.save(content, request.params.id!, revision);
    if (!saved) throw new HttpError(409, 'STALE_WRITE', '构思已在别处保存了新版本，请重新打开后再尝试。');
    return saved;
  });
  router.post('/v1/plans/:id/advice', async (request) => {
    const plan = repos.plans.get(request.params.id!);
    const { cardId, question } = Advice.parse(request.body);
    const card = plan?.cards.find((item) => item.id === cardId);
    if (!plan || !card) throw notFound('没有找到构思卡片');
    const model = discussionModel(repos, undefined);
    if (!model) throw badRequest('请先配置默认模型。');
    const source = repos.sources.get(model.sourceId)!;
    const context = plan.links.filter((link) => link.from === cardId || link.to === cardId).slice(0, 20).map((link) => ({
      type: link.type, direction: link.from === cardId ? '后续' : '前置',
      title: plan.cards.find((item) => item.id === (link.from === cardId ? link.to : link.from))?.title,
    }));
    try {
      const result = await streamChat({
        model: model.modelId, protocol: source.protocol, baseUrl: source.baseUrl, apiKey: await decryptApiKey(source.id),
        system: '你是网文构思教练。指出选中卡片和相邻关系中的一个具体问题，提出一两个可以让作者自己决定的追问。用简体中文，300 字以内。保持作者所有权，不生成正文、完整章纲或完整场景，不替作者作出决定。',
        messages: [{ role: 'user', content: JSON.stringify({ card: { title: card.title, type: card.type, notes: card.notes }, context, question }) }],
        maxTokens: 1500, signal: AbortSignal.timeout(60_000),
      }, () => undefined);
      if (!result.text.trim()) throw badRequest('模型没有返回讨论内容。');
      return { text: result.text, model: model.modelId };
    } catch (error) { throw badRequest(error instanceof Error ? error.message : '构思讨论失败'); }
  });
}
