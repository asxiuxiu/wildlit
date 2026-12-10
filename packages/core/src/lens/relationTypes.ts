export interface RelationTypeDef {
  type: string;
  label: string;
  /** from 与 to 的方向含义，写进提示词 */
  guide: string;
  /**
   * 结构关系：from 是上层判断，to 是撑起它的下层节点，参与失效计算（ARCHITECTURE §4.3）。
   * 不进拆书提示词，只由用户在编辑关系时添加。
   */
  structural?: boolean;
}

export const RELATION_TYPE_REGISTRY: Record<string, RelationTypeDef> = {
  follows: { type: 'follows', label: '承接', guide: 'to 紧接 from 发生，叙事上顺势推进' },
  causes: { type: 'causes', label: '因果', guide: 'from 直接导致 to 发生：去掉 from，to 就不会发生；只是先后发生用 follows' },
  foreshadows: { type: 'foreshadows', label: '铺垫', guide: 'from 提前埋下 to 的线索或情绪' },
  reinforces: { type: 'reinforces', label: '强化', guide: 'from 加强 to 的效果或可信度' },
  pays_off: { type: 'pays_off', label: '兑现', guide: 'to 兑现 from 立下的期待或承诺' },
  escalates: { type: 'escalates', label: '升级', guide: 'to 把 from 的压力或代价推高' },
  transitions: { type: 'transitions', label: '切换', guide: 'to 接在 from 之后，但换了时间、地点、视角或主线；note 写清换了什么、靠什么衔接' },
  contrasts: { type: 'contrasts', label: '对照', guide: 'from 与 to 构成对比或反差，读者因对照而更清楚两者' },
  illustrates: { type: 'illustrates', label: '例证', guide: 'from 是 to 所说明写法的一个具体原文实例；解释这个例子让读者读出了什么' },
  contains: { type: 'contains', label: '包含', guide: 'from 是上层判断，to 是撑起它的下层节点；to 变了，from 可能不再准确', structural: true },
};

/** 镜头关系之外，用户总能添加的结构关系 */
export const STRUCTURAL_RELATIONS = Object.values(RELATION_TYPE_REGISTRY).filter((def) => def.structural).map((def) => def.type);

export function getRelationType(type: string): RelationTypeDef | undefined {
  return RELATION_TYPE_REGISTRY[type];
}

export function isValidRelationType(type: string): boolean {
  return type in RELATION_TYPE_REGISTRY;
}
