import { describe, expect, it } from 'vitest';
import { getPreset, parsePresets } from '@inkframe/core';

const samplegw = {
  key: 'samplegw',
  label: 'SampleGW 网关',
  protocol: 'anthropic-chat',
  baseUrl: 'https://gateway.example.com',
  models: [{ id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', contextWindow: 1048576 }],
};
const kimi = {
  key: 'kimi-coding',
  label: 'Kimi for Coding',
  protocol: 'openai-chat',
  baseUrl: 'https://api.kimi.com/coding/v1',
  models: [{ id: 'k3.1-pro', displayName: 'Kimi K3.1 Pro', contextWindow: 1048576 }],
};

describe('core/model/preset', () => {
  it('只保留校验通过且协议已实现的预设，支持裸数组与 { presets } 两种写法', () => {
    const unimplemented = { ...kimi, key: 'future', protocol: 'gemini-chat' };
    const presets = parsePresets({ presets: [samplegw, kimi, unimplemented, { key: 'broken' }] });
    expect(presets.map((preset) => preset.key)).toEqual(['samplegw', 'kimi-coding']);
    expect(presets[0]!.protocol).toBe('anthropic-chat');
    expect(parsePresets([kimi]).map((preset) => preset.key)).toEqual(['kimi-coding']);
  });

  it('空值或非法结构返回空列表', () => {
    expect(parsePresets(null)).toEqual([]);
    expect(parsePresets({})).toEqual([]);
    expect(parsePresets('nope')).toEqual([]);
  });

  it('getPreset 按 key 查找', () => {
    const presets = parsePresets([kimi]);
    expect(getPreset(presets, 'kimi-coding')?.baseUrl).toBe('https://api.kimi.com/coding/v1');
    expect(getPreset(presets, 'no-such-key')).toBeUndefined();
  });

  it('预设可携带自定义请求头，拒绝非法头名称和换行', () => {
    const withHeaders = { ...kimi, headers: { 'x-opencode-session': 'stable-id', 'user-agent': 'inkframe/0.1.0' } };
    expect(parsePresets([withHeaders])[0]?.headers).toEqual(withHeaders.headers);
    expect(parsePresets([{ ...kimi, headers: { 'bad header': 'x' } }])).toEqual([]);
    expect(parsePresets([{ ...kimi, headers: { 'x-test': 'bad\r\nvalue' } }])).toEqual([]);
  });
});
