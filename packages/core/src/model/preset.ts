import { ProviderPresetSchema, type ProviderPreset, type ProviderProtocol } from '@inkframe/shared';

export type { ProviderPreset, ProviderProtocol };
export type { ModelInfo } from '@inkframe/shared';

const IMPLEMENTED_PROTOCOLS: ReadonlySet<ProviderProtocol> = new Set(['openai-chat', 'anthropic-chat']);

/**
 * 个人预设文件的解析：只做校验与过滤，不碰文件系统（core 是纯领域层）。
 * 支持裸数组或 `{ presets: [...] }`；读不到文件由调用方决定。
 */
export function parsePresets(raw: unknown): ProviderPreset[] {
  const list = Array.isArray(raw) ? raw : (raw as { presets?: unknown } | null)?.presets;
  if (!Array.isArray(list)) return [];
  const presets: ProviderPreset[] = [];
  for (const item of list) {
    const parsed = ProviderPresetSchema.safeParse(item);
    if (parsed.success && IMPLEMENTED_PROTOCOLS.has(parsed.data.protocol)) presets.push(parsed.data);
  }
  return presets;
}

export function getPreset(presets: ProviderPreset[], key: string): ProviderPreset | undefined {
  return presets.find((preset) => preset.key === key);
}
