import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppContext } from '../context';
import type { Router } from '../router';
import { describeFields, getNodeType, getRelationType, LensSpecSchema, STRUCTURAL_RELATIONS } from '@inkframe/core';
import { RunDepthSchema, type LensTypesResponse } from '@inkframe/shared';
import { badRequest, notFound } from '../http';
import { reviewStats } from '../services/reviewStats';

const BUILTINS_DIR = resolve(__dirname, '../../../core/src/lens/builtins');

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
    if (!lens) throw notFound('镜头不存在');
    const spec = LensSpecSchema.parse(JSON.parse(lens.spec));
    return {
      nodeTypes: spec.nodeTypes.flatMap((type) => {
        const def = getNodeType(type);
        return def ? [{ type, label: def.label, question: def.question, fields: describeFields(def.attrsSchema) }] : [];
      }),
      relationTypes: [...spec.relationTypes, ...STRUCTURAL_RELATIONS.filter((type) => !spec.relationTypes.includes(type))].flatMap((type) => {
        const def = getRelationType(type);
        return def ? [{ type, label: def.label, guide: def.guide, structural: def.structural === true }] : [];
      }),
    };
  });

  /** 按角度汇总审阅状态（S4 §4.4）：纯读，不写库 */
  router.get('/v1/lens/:key/:version/review-stats', (request) => {
    const lens = ctx.repos.lens.getByKey(request.params.key!, Number.parseInt(request.params.version!, 10));
    if (!lens) throw notFound('镜头不存在');
    const depthRaw = request.url.searchParams.get('depth');
    const depth = depthRaw ? RunDepthSchema.safeParse(depthRaw) : null;
    if (depth && !depth.success) throw badRequest('depth 只能是 quick 或 deep');
    const modelId = request.url.searchParams.get('modelId') || undefined;
    return reviewStats(ctx.repos, lens.id, { ...(depth?.success ? { depth: depth.data } : {}), ...(modelId ? { modelId } : {}) });
  });

  router.post('/v1/lens/seed-builtins', () => {
    const golden3Path = join(BUILTINS_DIR, 'golden3.json');
    const golden3Raw = readFileSync(golden3Path, 'utf8');
    const golden3Spec = LensSpecSchema.parse(JSON.parse(golden3Raw));

    const existing = ctx.repos.lens.getByKey(golden3Spec.key, golden3Spec.version);
    if (existing) {
      return { seeded: false, message: '内置镜头已存在' };
    }

    ctx.repos.lens.insert({
      key: golden3Spec.key,
      version: golden3Spec.version,
      name: golden3Spec.name,
      spec: JSON.stringify(golden3Spec),
      builtin: true,
    });

    return { seeded: true };
  });
}
