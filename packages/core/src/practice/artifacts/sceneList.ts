import { SCENE_FIELDS, SceneListContentSchema, type ComparisonItem, type HardCheck, type Scene, type SceneListContent } from '@inkframe/shared';
import { fieldStatus } from '../compare';
import type { ArtifactDef } from './types';

/** 必须写清的三栏：没有它们，一场戏就说不清在干什么 */
const REQUIRED = ['goal', 'obstacle', 'result'] as const;

export const blankScene = (id: string): Scene => ({ id, title: '', goal: '', obstacle: '', turn: '', result: '', link: '' });

const written = (scene: Scene): boolean => SCENE_FIELDS.some((field) => scene[field.key].trim() !== '');

/** 场景清单：一串场景，每场目标、阻碍、转折、结果、承接（PRAC-042）。定位键是 `场景id.字段` */
export const sceneListArtifact: ArtifactDef<SceneListContent> = {
  kind: 'scene_list',
  label: '场景清单',
  schema: SceneListContentSchema,
  empty: () => ({ scenes: [blankScene('s1')] }),
  isEmpty: (content) => content.scenes.every((scene) => !written(scene)),
  constraints: ['maxNodes', 'maxChars', 'forbidden'],
  segments: (content) => content.scenes.flatMap((scene, index) => SCENE_FIELDS.map((field) => ({
    target: { kind: 'field' as const, path: `${scene.id}.${field.key}` },
    label: `场景 ${index + 1} · ${field.label}`,
    text: scene[field.key],
  }))),
  check: (content, spec) => {
    const scenes = content.scenes.filter(written);
    const checks: HardCheck[] = [];
    const max = spec.constraints.maxNodes;
    if (max) {
      checks.push({
        id: 'sceneCount',
        ok: scenes.length >= 1 && scenes.length <= max,
        rule: `场景数 ≤ ${max}`,
        actual: `${scenes.length} 场`,
        required: `1–${max} 场`,
        target: scenes.length > max ? { kind: 'field', path: `${scenes[max]!.id}.title` } : null,
      });
    }
    const incomplete = scenes.flatMap((scene) => {
      const index = content.scenes.indexOf(scene);
      const missing = REQUIRED.filter((key) => !scene[key].trim());
      return missing.length ? [{ scene, index, missing }] : [];
    });
    const first = incomplete[0];
    checks.push({
      id: 'scenesComplete',
      ok: scenes.length > 0 && incomplete.length === 0,
      rule: '每场戏都写了目标、阻碍、结果',
      actual: scenes.length === 0
        ? '还没有写任何场景'
        : incomplete.length === 0
          ? `${scenes.length} 场都已写全`
          : incomplete.slice(0, 3).map((item) => `场景 ${item.index + 1} 缺${item.missing.map((key) => SCENE_FIELDS.find((field) => field.key === key)!.label).join('、')}`).join('；'),
      required: '每场三栏都有内容',
      target: first ? { kind: 'field', path: `${first.scene.id}.${first.missing[0]}` } : scenes.length === 0 ? { kind: 'field', path: `${content.scenes[0]!.id}.title` } : null,
    });
    return checks;
  },
  compare: (left, right) => {
    const ids: string[] = [];
    for (const scene of [...left.scenes, ...right.scenes]) if (!ids.includes(scene.id)) ids.push(scene.id);
    const items: ComparisonItem[] = [];
    for (const id of ids) {
      const l = left.scenes.find((scene) => scene.id === id);
      const r = right.scenes.find((scene) => scene.id === id);
      const li = l ? left.scenes.indexOf(l) : -1;
      const ri = r ? right.scenes.indexOf(r) : -1;
      const place = li >= 0 && ri >= 0 && li !== ri ? `场景 ${li + 1} → ${ri + 1}` : `场景 ${(ri >= 0 ? ri : li) + 1}`;
      for (const field of SCENE_FIELDS) {
        const a = l?.[field.key] ?? '';
        const b = r?.[field.key] ?? '';
        if (!a.trim() && !b.trim()) continue;
        items.push({ key: `${id}.${field.key}`, label: `${place} · ${field.label}`, status: fieldStatus(a, b), left: l ? a : null, right: r ? b : null, leftIndex: null, rightIndex: null });
      }
    }
    return items;
  },
};
