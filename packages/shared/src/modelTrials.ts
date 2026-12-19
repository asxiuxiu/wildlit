import type { TrialKind } from './schemas/source';

export const trialSystem = '【象外·模型试聊】只处理下列虚构例子，按要求简短回答。';
export const trialOutputLimit = 768;
export const trialCases: Record<TrialKind, { label: string; prompt: string }> = {
  short: {
    label: '接一句话',
    prompt: '街角的修表铺关门了，门口的钟还在走。请接一句话，别替我编故事。',
  },
  structured: {
    label: '按格式整理',
    prompt: '纸船是青色的。只输出一个 JSON 对象，严格按这个示例填写颜色，保留两层结构，不加解释或代码框。示例 {"label":{"color":"白"}}。颜色只填一个汉字。',
  },
  correction: {
    label: '长段落中的更正',
    prompt: [
      '以下是一次虚构的仓库核对。初记，木箱为红色。',
      ...Array.from({ length: 96 }, (_, i) => `第${i + 1}排放有${i % 5 + 2}把折椅，数量已核实。`),
      '更正，木箱最后确认为蓝色，初记有误。',
      '根据最后的更正，木箱是什么颜色？只答两个汉字。',
    ].join('\n'),
  },
};
