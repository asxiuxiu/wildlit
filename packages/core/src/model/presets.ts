import type { ProviderPreset } from '@inkframe/shared';

export const PRESETS: ProviderPreset[] = [
  {
    key: 'kimi-coding',
    label: 'Kimi for Coding',
    protocol: 'openai-chat',
    baseUrl: 'https://api.kimi.com/coding/v1',
    models: [
      { id: 'k3.1-pro', displayName: 'Kimi K3.1 Pro', contextWindow: 1048576 },
      { id: 'k3.1-turbo', displayName: 'Kimi K3.1 Turbo', contextWindow: 262144 },
    ],
  },
  {
    key: 'zai-coding',
    label: 'Z.AI Coding Plan',
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    models: [
      { id: 'glm-4.7', displayName: 'GLM 4.7', contextWindow: 204800 },
      { id: 'glm-4.7-flash', displayName: 'GLM 4.7 Flash', contextWindow: 204800 },
    ],
  },
  {
    key: 'zhipu-coding',
    label: 'Zhipu AI Coding Plan',
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-4-plus', displayName: 'GLM 4 Plus', contextWindow: 131072 },
      { id: 'glm-4-air', displayName: 'GLM 4 Air', contextWindow: 131072 },
    ],
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-chat', displayName: 'DeepSeek Chat', contextWindow: 65536 },
      { id: 'deepseek-reasoner', displayName: 'DeepSeek Reasoner', contextWindow: 65536 },
    ],
  },
  {
    key: 'minimax-io',
    label: 'MiniMax (minimax.io)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.minimax.io/v1',
    models: [
      { id: 'abab6.5s-chat', displayName: 'ABAB 6.5S', contextWindow: 245760 },
    ],
  },
  {
    key: 'minimax-cn',
    label: 'MiniMax (minimaxi.com)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.minimaxi.com/v1',
    models: [
      { id: 'abab6.5s-chat', displayName: 'ABAB 6.5S', contextWindow: 245760 },
    ],
  },
  {
    key: 'alibaba-cn',
    label: 'Alibaba Coding Plan (国内)',
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-plus', displayName: 'Qwen Plus', contextWindow: 131072 },
      { id: 'qwen-max', displayName: 'Qwen Max', contextWindow: 32768 },
    ],
  },
  {
    key: 'alibaba-intl',
    label: 'Alibaba Coding Plan (国际)',
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-plus', displayName: 'Qwen Plus', contextWindow: 131072 },
      { id: 'qwen-max', displayName: 'Qwen Max', contextWindow: 32768 },
    ],
  },
];
