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
  betrays: { type: 'betrays', label: '流露', guide: '从表面诉求指向未说的顾虑，写明哪一处言行差异使这层顾虑成为可能' },
  frames_gap: { type: 'frames_gap', label: '限定留白', guide: '从可见细节指向叙述留白，说明已知线索限定了哪些未知' },
  parries: { type: 'parries', label: '接招', guide: '从话语动作指向回应，说明对方接下或避开了什么要求' },
  defers: { type: 'defers', label: '延宕', guide: '从期待的起点指向延迟回应的动作，须有后续阻滞的直接证据' },
  follows: { type: 'follows', label: '承接', guide: 'to 紧接 from 发生，叙事上顺势推进' },
  causes: { type: 'causes', label: '因果', guide: 'from 直接导致 to 发生：去掉 from，to 就不会发生；只是先后发生用 follows' },
  foreshadows: { type: 'foreshadows', label: '铺垫', guide: 'from 提前埋下 to 的线索或情绪' },
  reinforces: { type: 'reinforces', label: '强化', guide: 'from 加强 to 的效果或可信度' },
  pays_off: { type: 'pays_off', label: '兑现', guide: 'to 兑现 from 立下的期待或承诺' },
  escalates: { type: 'escalates', label: '升级', guide: 'to 把 from 的压力或代价推高' },
  transitions: { type: 'transitions', label: '切换', guide: 'to 接在 from 之后，但换了时间、地点、视角或主线；note 写清换了什么、靠什么衔接' },
  contrasts: { type: 'contrasts', label: '对照', guide: 'from 与 to 构成对比或反差，读者因对照而更清楚两者' },
  signals: { type: 'signals', label: '暗示', guide: '从具体语料指向写法，解释哪一处措辞暗示了什么身份、习惯或规则。只说明可能的读法，不把暗示写成事实' },
  characterizes: { type: 'characterizes', label: '侧写', guide: '从言行或称谓指向写法，说明如何通过旁人的反应间接写出人物处境或关系' },
  echoes: { type: 'echoes', label: '呼应', guide: '从先出现的细节指向后一次变奏，说明相似之处与变化。仅同场出现不算呼应' },
  illustrates: { type: 'illustrates', label: '例证', guide: 'from 是 to 所说明写法的一个具体原文实例；解释这个例子让读者读出了什么' },
  contains: { type: 'contains', label: '包含', guide: 'from 是上层判断，to 是撑起它的下层节点；to 变了，from 可能不再准确', structural: true },
};

/** 镜头关系之外，用户总能添加的结构关系 */
export const STRUCTURAL_RELATIONS = Object.values(RELATION_TYPE_REGISTRY).filter((def) => def.structural).map((def) => def.type);

export function getRelationType(type: string): RelationTypeDef | undefined {
  return RELATION_TYPE_REGISTRY[type];
}

/** 只约束可核实的端点，含义是否成立仍需结合两端证据判断。 */
export function relationIssue(type: string, from: string, to: string): string | null {
  const endpoints: Record<string, [string,string]> = {
    betrays:['spoken_intent','guarded_need'], frames_gap:['concrete_detail','narrative_gap'],
    parries:['speech_move','speech_response'], defers:['reader_promise','promise_change'],
  };
  const pair = type === 'pays_off' && [from,to].some(t => t === 'reader_promise' || t === 'promise_change')
    ? ['reader_promise','promise_change'] : endpoints[type];
  if (pair && (from !== pair[0] || to !== pair[1])) return getRelationType(type)?.guide ?? '请核对起点和终点。';
  if (['illustrates', 'signals', 'characterizes'].includes(type)
    && (from !== 'language_example' || to !== 'atmosphere_mechanism')) {
    return '从语料连向它所说明的写法。两个细节可按实际内容选择对照或呼应。';
  }
  if (type === 'echoes' && from !== to) return '请在两处同类细节间说明呼应与变化。';
  return null;
}

export function isValidRelationType(type: string): boolean {
  return Object.hasOwn(RELATION_TYPE_REGISTRY, type);
}
