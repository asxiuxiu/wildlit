export interface RelationTypeDef {
  type: string;
  label: string;
}

export const RELATION_TYPE_REGISTRY: Record<string, RelationTypeDef> = {
  follows: { type: 'follows', label: '承接' },
  causes: { type: 'causes', label: '因果' },
  foreshadows: { type: 'foreshadows', label: '铺垫' },
  reinforces: { type: 'reinforces', label: '强化' },
  pays_off: { type: 'pays_off', label: '兑现' },
  escalates: { type: 'escalates', label: '升级' },
};

export function getRelationType(type: string): RelationTypeDef | undefined {
  return RELATION_TYPE_REGISTRY[type];
}

export function isValidRelationType(type: string): boolean {
  return type in RELATION_TYPE_REGISTRY;
}
