import { describe, expect, it } from 'vitest';
import { listPresets, getPreset } from '@inkframe/core';

describe('core/model/preset', () => {
  it('listPresets 返回校验通过的预设', () => {
    const presets = listPresets();
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      expect(preset.key.length).toBeGreaterThan(0);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.protocol).toBe('openai-chat');
      expect(preset.baseUrl).toMatch(/^https:\/\//);
      for (const model of preset.models) {
        expect(model.id.length).toBeGreaterThan(0);
        expect(model.displayName.length).toBeGreaterThan(0);
      }
    }
  });

  it('getPreset 按 key 找到预设', () => {
    const kimi = getPreset('kimi-coding');
    expect(kimi?.label).toBe('Kimi for Coding');
    expect(kimi?.baseUrl).toBe('https://api.kimi.com/coding/v1');
    expect(getPreset('no-such-key')).toBeUndefined();
  });

  it('listPresets 只包含已实现协议的预设', () => {
    for (const preset of listPresets()) {
      expect(['openai-chat']).toContain(preset.protocol);
    }
  });
});
