import { describe, expect, it } from 'vitest';
import type { ExerciseSpec, OpeningContent, ProseContent } from '@inkframe/shared';
import { ArtifactNotImplementedError, artifactPromptText, compareParagraphs, countChapters, deriveExerciseDraft, getArtifactDef, isValidTarget, machineCheck, parseArtifactContent, registeredArtifactKinds } from '../src';

const spec = (patch: Partial<ExerciseSpec> = {}): ExerciseSpec => ({
  goal: '重建失控开场', artifactKind: 'opening', material: 'new', constraints: {}, feedbackFocus: [], allowReference: true, sourceEvidenceIds: [], ...patch,
});

const opening = (fields: Partial<OpeningContent['fields']> = {}): OpeningContent => {
  const content = getArtifactDef('opening').empty() as OpeningContent;
  return { fields: { ...content.fields, ...fields } };
};

describe('产物注册表', () => {
  it('实现开篇结构、正文与场景清单，其余抛未实现', () => {
    expect(registeredArtifactKinds().sort()).toEqual(['opening', 'prose', 'scene_list']);
    expect(() => getArtifactDef('outline')).toThrow(ArtifactNotImplementedError);
    expect(() => getArtifactDef('custom')).toThrow(ArtifactNotImplementedError);
  });

  it('空白判定：开篇 8 个字段全为空字符串，正文所有段落为空', () => {
    expect(getArtifactDef('opening').isEmpty(opening())).toBe(true);
    expect(getArtifactDef('opening').isEmpty(opening({ hook: ' ' }))).toBe(false);
    expect(getArtifactDef('prose').isEmpty({ paragraphs: [''] })).toBe(true);
    expect(getArtifactDef('prose').isEmpty({ paragraphs: ['', ''] })).toBe(true);
    expect(getArtifactDef('prose').isEmpty({ paragraphs: ['', '他醒了。'] })).toBe(false);
  });

  it('内容按产物 schema 校验：缺字段、段落为空数组都拒绝', () => {
    expect(parseArtifactContent('opening', { fields: { opening: '' } }).ok).toBe(false);
    expect(parseArtifactContent('prose', { paragraphs: [] }).ok).toBe(false);
    expect(parseArtifactContent('prose', { paragraphs: ['a'] }).ok).toBe(true);
  });
});

describe('机器校验', () => {
  it('字段完整：逐个列出缺的字段，定位到第一个', () => {
    const [check] = machineCheck('opening', opening({ opening: '他醒来时嘴里全是铁锈味。', protagonist: '醒来的少年' }), spec());
    expect(check).toMatchObject({ id: 'fieldsComplete', ok: false, required: '8/8', target: { kind: 'field', path: 'desire' } });
    expect(check!.actual).toContain('2/8');
    expect(check!.actual).toContain('想要什么');
  });

  it('字数：不计空白；超出时定位到最长的片段', () => {
    const content: ProseContent = { paragraphs: ['一二三 四五', '六七八九十十一'] };
    const checks = machineCheck('prose', content, spec({ artifactKind: 'prose', constraints: { maxChars: 10 } }));
    const chars = checks.find((item) => item.id === 'maxChars')!;
    expect(chars).toMatchObject({ ok: false, actual: '12 字', required: '≤ 10 字', target: { kind: 'paragraph', index: 1 } });
    expect(machineCheck('prose', content, spec({ artifactKind: 'prose', constraints: { maxChars: 12 } })).find((item) => item.id === 'maxChars')!.ok).toBe(true);
  });

  it('章节数：按「第 N 章」标题段计数，没有标题时有正文算 1 章', () => {
    expect(countChapters(['他醒了。', '雨还在下。']).count).toBe(1);
    expect(countChapters(['第一章 醒', '他醒了。', '第2章 雨', '雨还在下。']).count).toBe(2);
    const check = machineCheck('prose', { paragraphs: ['第一章 醒', '他醒了。', '第二章 雨', '雨。'] }, spec({ artifactKind: 'prose', constraints: { chapterCount: 3 } })).find((item) => item.id === 'chapterCount')!;
    expect(check).toMatchObject({ ok: false, rule: '3 章结构', actual: '2 章', target: { kind: 'paragraph', index: 2 } });
  });

  it('视角：第三人称时叙述里不能有「我」，对白里的不算', () => {
    const ok = machineCheck('prose', { paragraphs: ['他说：「我不去。」'] }, spec({ artifactKind: 'prose', constraints: { pov: '第三人称' } })).find((item) => item.id === 'pov')!;
    expect(ok.ok).toBe(true);
    const bad = machineCheck('prose', { paragraphs: ['他醒了。', '我看见雨。'] }, spec({ artifactKind: 'prose', constraints: { pov: '第三人称' } })).find((item) => item.id === 'pov')!;
    expect(bad).toMatchObject({ ok: false, target: { kind: 'paragraph', index: 1 } });
  });

  it('禁用捷径：每个禁用词一条，命中时写明出现在哪', () => {
    const checks = machineCheck('opening', opening({ desire: '靠金手指翻身' }), spec({ constraints: { forbidden: ['金手指', '系统'] } }));
    const golden = checks.find((item) => item.rule === '不使用「金手指」')!;
    expect(golden).toMatchObject({ ok: false, actual: '出现在 想要什么', target: { kind: 'field', path: 'desire' } });
    expect(checks.find((item) => item.rule === '不使用「系统」')!.ok).toBe(true);
  });

  it('不支持的限制项不检查：开篇结构没有章节数', () => {
    const checks = machineCheck('opening', opening(), spec({ constraints: { chapterCount: 3 } }));
    expect(checks.some((item) => item.id === 'chapterCount')).toBe(false);
  });
});

describe('反馈定位与提示词', () => {
  it('target 只能指向存在的字段或段落', () => {
    expect(isValidTarget('opening', opening(), { kind: 'field', path: 'hook' })).toBe(true);
    expect(isValidTarget('opening', opening(), { kind: 'field', path: 'meta.chapters' })).toBe(false);
    expect(isValidTarget('opening', opening(), { kind: 'paragraph', index: 0 })).toBe(false);
    expect(isValidTarget('prose', { paragraphs: ['a', 'b'] }, { kind: 'paragraph', index: 1 })).toBe(true);
    expect(isValidTarget('prose', { paragraphs: ['a', 'b'] }, { kind: 'paragraph', index: 2 })).toBe(false);
  });

  it('产物全文逐行带定位键', () => {
    const text = artifactPromptText('prose', { paragraphs: ['他醒了。', ''] });
    expect(text).toBe('[paragraph:0] §1：他醒了。\n[paragraph:1] §2：（空）');
  });
});

describe('默认练习推导', () => {
  const lens = { name: '黄金三章', exerciseHooks: { artifactKinds: ['opening'], feedbackFocus: ['期待链', '章末钩子', '信息投放'] } };

  it('从节点推出目标、产物、限制、关注点，镜头声明的产物排第一', () => {
    const draft = deriveExerciseDraft({ lens, nodes: [{ type: 'expectation', typeLabel: '期待', title: '被数到的会是谁', attrs: {} }], evidenceIds: ['e1'] });
    expect(draft.title).toBe('期待 · 被数到的会是谁');
    expect(draft.spec.goal).toContain('被数到的会是谁');
    expect(draft.artifactKinds).toEqual(['opening', 'prose', 'scene_list']);
    expect(draft.spec.artifactKind).toBe('opening');
    expect(draft.spec.feedbackFocus).toEqual(['期待链', '章末钩子', '信息投放']);
    expect(draft.spec.constraints.forbidden).toEqual(['金手指']);
    expect(draft.spec.sourceEvidenceIds).toEqual(['e1']);
    expect(draft.constraintsByKind.prose?.chapterCount).toBe(1);
    expect(draft.derivedFrom).toContain('「期待」');
  });

  it('来源本身就是金手指开篇时不默认禁用它；结论来源的目标带上结论', () => {
    const draft = deriveExerciseDraft({ lens, nodes: [{ type: 'opening_mode', typeLabel: '开篇方式', title: '金手指入场', attrs: { mode: '金手指' } }], conclusion: '抓人的是失控，不是疼痛', evidenceIds: [] });
    expect(draft.spec.constraints.forbidden).toEqual([]);
    expect(draft.spec.goal).toContain('抓人的是失控');
    expect(draft.title.startsWith('检验结论')).toBe(true);
  });

  it('多节点组合：目标列出各角度', () => {
    const draft = deriveExerciseDraft({ lens, nodes: [{ type: 'opening_mode', typeLabel: '开篇方式', title: 'a', attrs: {} }, { type: 'chapter_hook', typeLabel: '章末钩子', title: 'b', attrs: {} }], evidenceIds: [] });
    expect(draft.spec.goal).toContain('「开篇方式」「章末钩子」');
    expect(draft.spec.feedbackFocus[0]).toBe('开篇方式');
  });
});

describe('版本比较', () => {
  it('开篇按字段路径：未变 / 改 / 删 / 增，方向从左到右', () => {
    const items = getArtifactDef('opening').compare(opening({ expectation: '能否脱身', firstConflict: '狱卒搜身', opening: '同' }), opening({ expectation: '为什么不敢用刀', hook: '名字', opening: '同' }));
    const status = Object.fromEntries(items.map((item) => [item.key, item.status]));
    expect(status).toMatchObject({ opening: 'same', expectation: 'modified', firstConflict: 'removed', hook: 'added', desire: 'same' });
    expect(items).toHaveLength(8);
  });

  it('正文按段落：内容不变的段对齐，空段不参与，其余按位置配对', () => {
    expect(compareParagraphs(['a', '', 'b', 'c'], ['a', 'x', 'b']).map((item) => [item.label, item.status])).toEqual([
      ['§1', 'same'], ['§2', 'added'], ['§3', 'same'], ['§4', 'removed'],
    ]);
    expect(compareParagraphs(['a', 'b'], ['a', 'b2']).map((item) => item.status)).toEqual(['same', 'modified']);
  });
});

describe('场景清单', () => {
  const scene = (id: string, patch: Partial<Record<'title' | 'goal' | 'obstacle' | 'turn' | 'result' | 'link', string>> = {}) => ({ id, title: '', goal: '', obstacle: '', turn: '', result: '', link: '', ...patch });
  const def = getArtifactDef('scene_list');

  it('空白判定与 schema：一场空白戏是空白，重复 id 拒绝', () => {
    expect(def.isEmpty(def.empty())).toBe(true);
    expect(def.isEmpty({ scenes: [scene('s1'), scene('s2', { goal: '找到钥匙' })] } as never)).toBe(false);
    expect(parseArtifactContent('scene_list', { scenes: [scene('s1'), scene('s1')] }).ok).toBe(false);
    expect(parseArtifactContent('scene_list', { scenes: [scene('x1')] }).ok).toBe(false);
    expect(parseArtifactContent('scene_list', { scenes: [scene('s3')] }).ok).toBe(true);
  });

  it('机器校验：场景数上限与三栏完整，定位到缺的那一栏', () => {
    const content = { scenes: [scene('s1', { title: '雨夜敲门', goal: '借宿', obstacle: '店主拒绝', result: '被收留' }), scene('s4', { title: '柴房', goal: '躲过搜查' })] };
    const checks = machineCheck('scene_list', content as never, spec({ artifactKind: 'scene_list', constraints: { maxNodes: 1 } }));
    expect(checks.find((check) => check.id === 'sceneCount')).toMatchObject({ ok: false, actual: '2 场', target: { kind: 'field', path: 's4.title' } });
    const complete = checks.find((check) => check.id === 'scenesComplete')!;
    expect(complete).toMatchObject({ ok: false, target: { kind: 'field', path: 's4.obstacle' } });
    expect(complete.actual).toContain('场景 2 缺阻碍、结果');
    expect(isValidTarget('scene_list', content as never, { kind: 'field', path: 's4.turn' })).toBe(true);
    expect(isValidTarget('scene_list', content as never, { kind: 'field', path: 's9.turn' })).toBe(false);
    expect(artifactPromptText('scene_list', content as never)).toContain('[field:s1.goal] 场景 1 · 目标：借宿');
  });

  it('比较按场景 id 对齐：只换顺序不算改动，改了的栏标出', () => {
    const a = { scenes: [scene('s1', { title: '甲', goal: '一' }), scene('s2', { title: '乙', goal: '二' })] };
    const b = { scenes: [scene('s2', { title: '乙', goal: '二改' }), scene('s1', { title: '甲', goal: '一' })] };
    const items = def.compare(a as never, b as never);
    expect(items.filter((item) => item.status !== 'same').map((item) => item.key)).toEqual(['s2.goal']);
    expect(items.find((item) => item.key === 's1.title')!.label).toBe('场景 1 → 2 · 这场戏');
  });

  it('场景节点默认产物是场景清单', () => {
    const draft = deriveExerciseDraft({ lens: { name: '章纲与场景', exerciseHooks: { artifactKinds: ['scene_list', 'prose'], feedbackFocus: ['场景承接'] } }, nodes: [{ type: 'scene', typeLabel: '场景', title: '借刀逼出底牌', attrs: {} }], evidenceIds: [] });
    expect(draft.spec.artifactKind).toBe('scene_list');
    expect(draft.spec.constraints.maxNodes).toBe(6);
    expect(draft.spec.goal).toContain('借刀逼出底牌');
    expect(draft.spec.feedbackFocus).toContain('场景目标');
  });
});
