import { randomUUID } from 'node:crypto';
import type { AppContext } from '../context';
import type { Router } from '../router';
import { BUILTIN_LENSES, describeFields, getNodeType, getRelationType, LensSpecSchema, STRUCTURAL_RELATIONS } from '@inkframe/core';
import { SaveLensSchema, RunDepthSchema, type LensTypesResponse } from '@inkframe/shared';
import { badRequest, notFound } from '../http';
import { reviewStats } from '../services/reviewStats';

export function registerLensRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/lens', () => {
    const lenses = ctx.repos.lens.list();
    return lenses.map((lens) => ({
      id: lens.id,
      key: lens.key,
      version: lens.version,
      name: lens.name,
      builtin: lens.builtin === 1,
      spec: JSON.parse(lens.spec),
    }));
  });

  router.get('/v1/lens/:key/:version', (request) => {
    const key = request.params.key!;
    const version = Number.parseInt(request.params.version!, 10);
    const lens = ctx.repos.lens.getByKey(key, version);
    if (!lens) return null;
    return {
      id: lens.id,
      key: lens.key,
      version: lens.version,
      name: lens.name,
      builtin: lens.builtin === 1,
      spec: JSON.parse(lens.spec),
    };
  });

  /** 节点类型的字段与关系类型，供界面编辑节点（只读） */
  router.get('/v1/lens/:key/:version/types', (request): LensTypesResponse => {
    const lens = ctx.repos.lens.getByKey(request.params.key!, Number.parseInt(request.params.version!, 10));
    if (!lens) throw notFound('拆法不存在');
    const spec = LensSpecSchema.parse(JSON.parse(lens.spec));
    return {
      nodeTypes: spec.nodeTypes.flatMap((type) => {
        const def = getNodeType(type);
        if (!def) return [];
        const fields = def.askedByReader && spec.version >= 2 ? [] : describeFields(def.attrsSchema);
        return [{ type, label: def.label, question: def.question, fields }];
      }),
      relationTypes: [...spec.relationTypes, ...STRUCTURAL_RELATIONS.filter((type) => !spec.relationTypes.includes(type))].flatMap((type) => {
        const def = getRelationType(type);
        return def ? [{ type, label: def.label, guide: def.guide, structural: def.structural === true }] : [];
      }),
    };
  });

  /** 按角度汇总审阅状态：纯读，不写库 */
  router.get('/v1/lens/:key/:version/review-stats', (request) => {
    const lens = ctx.repos.lens.getByKey(request.params.key!, Number.parseInt(request.params.version!, 10));
    if (!lens) throw notFound('拆法不存在');
    const depthRaw = request.url.searchParams.get('depth');
    const depth = depthRaw ? RunDepthSchema.safeParse(depthRaw) : null;
    if (depth && !depth.success) throw badRequest('depth 只能是 quick 或 deep');
    const modelId = request.url.searchParams.get('modelId') || undefined;
    return reviewStats(ctx.repos, lens.id, { ...(depth?.success ? { depth: depth.data } : {}), ...(modelId ? { modelId } : {}) });
  });

  router.post('/v1/lens/custom', req => {
    const input = SaveLensSchema.parse(req.body);
    const source = ctx.repos.lens.get(input.sourceId);
    if (!source || (source.builtin && input.newVersion)) throw badRequest('请选择要复制的拆法，内置版本不可修改。');
    const spec = LensSpecSchema.parse(JSON.parse(source.spec));
    if (spec.nodeTypes.some(type => getNodeType(type)?.askedByReader)) throw badRequest('自由提问请直接填写问题。');
    const key = input.newVersion ? source.key : 'custom-' + randomUUID();
    const version = input.newVersion ? source.version + 1 : 1;
    if (ctx.repos.lens.getByKey(key,version)) throw badRequest('已有更新的版本，请选择最新版再保存。');
    const updated = { ...spec, baseKey:spec.baseKey ?? spec.key, key, version, name:input.name, questions:[input.question] };
    ctx.repos.lens.insert({ key, version, name:input.name, spec:JSON.stringify(updated) });
    return { key, version };
  });

  router.post('/v1/lens/seed-builtins', () => {
    let seeded = 0;
    for (const spec of BUILTIN_LENSES) {
      if (ctx.repos.lens.getByKey(spec.key, spec.version)) continue;
      ctx.repos.lens.insert({ key: spec.key, version: spec.version, name: spec.name, spec: JSON.stringify(spec), builtin: true });
      seeded += 1;
    }
    return seeded > 0 ? { seeded: true } : { seeded: false, message: '内置拆法已存在' };
  });
}
