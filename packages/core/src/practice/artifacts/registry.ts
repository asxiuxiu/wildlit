import type { ArtifactContent, ArtifactKind } from '@inkframe/shared';
import { openingArtifact } from './opening';
import { proseArtifact } from './prose';
import { sceneListArtifact } from './sceneList';
import type { ArtifactDef } from './types';

/** 产物注册表：新增一种产物只在这里加一项（S5 §八 #1）。未注册的 kind 抛「未实现」 */
const REGISTRY: Partial<Record<ArtifactKind, ArtifactDef>> = {
  opening: openingArtifact as unknown as ArtifactDef,
  prose: proseArtifact as unknown as ArtifactDef,
  scene_list: sceneListArtifact as unknown as ArtifactDef,
};

export class ArtifactNotImplementedError extends Error {
  constructor(readonly kind: string) {
    super(`产物类型「${kind}」尚未实现`);
    this.name = 'ArtifactNotImplementedError';
  }
}

export function getArtifactDef(kind: ArtifactKind | string): ArtifactDef {
  const def = REGISTRY[kind as ArtifactKind];
  if (!def) throw new ArtifactNotImplementedError(kind);
  return def;
}

export function registeredArtifactKinds(): ArtifactKind[] {
  return Object.keys(REGISTRY) as ArtifactKind[];
}

export type ParsedContent = { ok: true; content: ArtifactContent } | { ok: false; message: string };

export function parseArtifactContent(kind: ArtifactKind | string, raw: unknown): ParsedContent {
  const parsed = getArtifactDef(kind).schema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map((issue) => `${issue.path.join('.') || '内容'}：${issue.message}`).join('；') };
  return { ok: true, content: parsed.data };
}
