export interface RelationTypeDef {
  type: string;
  label: string;
  /** from 与 to 的方向含义，写进提示词 */
  guide: string;
}

export const RELATION_TYPE_REGISTRY: Record<string, RelationTypeDef> = {
  follows: { type: 'follows', label: '承接', guide: 'to 紧接 from 发生，叙事上顺势推进' },
  causes: { type: 'causes', label: '因果', guide: 'from 直接导致 to 发生：去掉 from，to 就不会发生；只是先后发生用 follows' },
  foreshadows: { type: 'foreshadows', label: '铺垫', guide: 'from 提前埋下 to 的线索或情绪' },
  reinforces: { type: 'reinforces', label: '强化', guide: 'from 加强 to 的效果或可信度' },
  pays_off: { type: 'pays_off', label: '兑现', guide: 'to 兑现 from 立下的期待或承诺' },
  escalates: { type: 'escalates', label: '升级', guide: 'to 把 from 的压力或代价推高' },
};

export function getRelationType(type: string): RelationTypeDef | undefined {
  return RELATION_TYPE_REGISTRY[type];
}

export function isValidRelationType(type: string): boolean {
  return type in RELATION_TYPE_REGISTRY;
}
