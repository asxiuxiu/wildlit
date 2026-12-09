import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppContext } from '../context';
import type { Router } from '../router';
import { LensSpecSchema } from '@inkframe/core';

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
