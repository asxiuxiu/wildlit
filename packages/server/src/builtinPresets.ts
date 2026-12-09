import type { ProviderPreset } from '@inkframe/core';

/**
 * 内置供应商预设：常见国内外 AI 供应商，用户只需填 API Key。
 * 这些预设随代码分发，个人预设（presets.json）可覆盖或追加。
 */
export const BUILTIN_PRESETS: ProviderPreset[] = [
  {
    key: 'openai',
    label: 'OpenAI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-4o', displayName: 'GPT-4o', contextWindow: 128000 },
      { id: 'gpt-4o-mini', displayName: 'GPT-4o Mini', contextWindow: 128000 },
      { id: 'gpt-4-turbo', displayName: 'GPT-4 Turbo', contextWindow: 128000 },
      { id: 'gpt-3.5-turbo', displayName: 'GPT-3.5 Turbo', contextWindow: 16385 },
    ],
  },
  {
    key: 'anthropic',
    label: 'Anthropic',
    protocol: 'anthropic-chat',
    baseUrl: 'https://api.anthropic.com',
    models: [
      { id: 'claude-sonnet-4-20250514', displayName: 'Claude Sonnet 4', contextWindow: 200000 },
      { id: 'claude-opus-4-20250514', displayName: 'Claude Opus 4', contextWindow: 200000 },
      { id: 'claude-3-5-sonnet-20241022', displayName: 'Claude 3.5 Sonnet', contextWindow: 200000 },
      { id: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku', contextWindow: 200000 },
    ],
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-chat', displayName: 'DeepSeek Chat', contextWindow: 64000 },
      { id: 'deepseek-reasoner', displayName: 'DeepSeek Reasoner', contextWindow: 64000 },
    ],
  },
  {
    key: 'moonshot',
    label: '月之暗面 (Moonshot)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'moonshot-v1-8k', displayName: 'Moonshot v1 8K', contextWindow: 8192 },
      { id: 'moonshot-v1-32k', displayName: 'Moonshot v1 32K', contextWindow: 32768 },
      { id: 'moonshot-v1-128k', displayName: 'Moonshot v1 128K', contextWindow: 131072 },
      { id: 'kimi-k2-0905-preview', displayName: 'Kimi K2', contextWindow: 131072 },
    ],
  },
  {
    key: 'zhipu',
    label: '智谱 AI (GLM)',
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      { id: 'glm-4-plus', displayName: 'GLM-4 Plus', contextWindow: 128000 },
      { id: 'glm-4-air', displayName: 'GLM-4 Air', contextWindow: 128000 },
      { id: 'glm-4-flash', displayName: 'GLM-4 Flash', contextWindow: 128000 },
      { id: 'glm-4-long', displayName: 'GLM-4 Long', contextWindow: 1048576 },
    ],
  },
  {
    key: 'qwen',
    label: '通义千问 (Qwen)',
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen-max', displayName: 'Qwen Max', contextWindow: 32768 },
      { id: 'qwen-plus', displayName: 'Qwen Plus', contextWindow: 131072 },
      { id: 'qwen-turbo', displayName: 'Qwen Turbo', contextWindow: 131072 },
      { id: 'qwen-long', displayName: 'Qwen Long', contextWindow: 1048576 },
    ],
  },
  {
    key: 'baidu',
    label: '百度文心 (ERNIE)',
    protocol: 'openai-chat',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    models: [
      { id: 'ernie-4.5-turbo-128k', displayName: 'ERNIE 4.5 Turbo', contextWindow: 131072 },
      { id: 'ernie-4.5-turbo-32k', displayName: 'ERNIE 4.5 Turbo 32K', contextWindow: 32768 },
      { id: 'ernie-speed-128k', displayName: 'ERNIE Speed', contextWindow: 131072 },
    ],
  },
  {
    key: 'doubao',
    label: '字节豆包 (Doubao)',
    protocol: 'openai-chat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      { id: 'doubao-pro-32k', displayName: '豆包 Pro 32K', contextWindow: 32768 },
      { id: 'doubao-pro-128k', displayName: '豆包 Pro 128K', contextWindow: 131072 },
      { id: 'doubao-lite-32k', displayName: '豆包 Lite 32K', contextWindow: 32768 },
    ],
  },
  {
    key: 'minimax',
    label: 'MiniMax',
    protocol: 'openai-chat',
    baseUrl: 'https://api.minimax.chat/v1',
    models: [
      { id: 'abab6.5s-chat', displayName: 'ABAB 6.5S', contextWindow: 245760 },
      { id: 'abab6.5g-chat', displayName: 'ABAB 6.5G', contextWindow: 8192 },
      { id: 'abab5.5-chat', displayName: 'ABAB 5.5', contextWindow: 16384 },
    ],
  },
  {
    key: 'siliconflow',
    label: '硅基流动 (SiliconFlow)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: [
      { id: 'deepseek-ai/DeepSeek-V3', displayName: 'DeepSeek V3', contextWindow: 64000 },
      { id: 'deepseek-ai/DeepSeek-R1', displayName: 'DeepSeek R1', contextWindow: 64000 },
      { id: 'Qwen/Qwen2.5-72B-Instruct', displayName: 'Qwen 2.5 72B', contextWindow: 131072 },
      { id: 'Qwen/Qwen2.5-32B-Instruct', displayName: 'Qwen 2.5 32B', contextWindow: 131072 },
    ],
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      { id: 'anthropic/claude-sonnet-4', displayName: 'Claude Sonnet 4', contextWindow: 200000 },
      { id: 'openai/gpt-4o', displayName: 'GPT-4o', contextWindow: 128000 },
      { id: 'deepseek/deepseek-chat', displayName: 'DeepSeek Chat', contextWindow: 64000 },
      { id: 'google/gemini-2.0-flash-001', displayName: 'Gemini 2.0 Flash', contextWindow: 1048576 },
    ],
  },
  {
    key: 'ollama',
    label: 'Ollama (本地)',
    protocol: 'openai-chat',
    baseUrl: 'http://localhost:11434/v1',
    models: [
      { id: 'qwen2.5:32b', displayName: 'Qwen 2.5 32B', contextWindow: 32768 },
      { id: 'qwen2.5:14b', displayName: 'Qwen 2.5 14B', contextWindow: 32768 },
      { id: 'deepseek-r1:32b', displayName: 'DeepSeek R1 32B', contextWindow: 64000 },
      { id: 'llama3.3:70b', displayName: 'Llama 3.3 70B', contextWindow: 131072 },
    ],
  },
];
