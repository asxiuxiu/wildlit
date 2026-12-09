import { ProviderPresetSchema, type ProviderPreset, type ProviderProtocol } from '@inkframe/shared';
import { PRESETS } from './presets';

export type { ProviderPreset, ProviderProtocol };
export type { ModelInfo } from '@inkframe/shared';

const IMPLEMENTED_PROTOCOLS: ReadonlySet<ProviderProtocol> = new Set(['openai-chat']);

let cached: ProviderPreset[] | null = null;

export function listPresets(): ProviderPreset[] {
  if (cached) return cached;
  const validated = PRESETS.map((preset) => ProviderPresetSchema.parse(preset));
  cached = validated.filter((preset) => IMPLEMENTED_PROTOCOLS.has(preset.protocol));
  return cached;
}

export function getPreset(key: string): ProviderPreset | undefined {
  return listPresets().find((preset) => preset.key === key);
}
