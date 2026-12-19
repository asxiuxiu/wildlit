import { describe, expect, it, vi } from 'vitest';
import type { Repos } from '@inkframe/db';
import { ModelTrialRequestSchema, trialCases, trialOutputLimit, type TrialKind } from '@inkframe/shared';
import { readTrials, runModelTrial, trialVersion } from '../src/services/modelTrial';
import type { ChatRequest } from '../src/providers/chat';
import { mockProvider, seed, withReplay } from './conversationReplay';

function job(repos: Repos, kind: TrialKind = 'short') {
  return { sourceId: 'replay', modelId: mockProvider.modelId, kind, version: trialVersion(repos.sources.get('replay')!) };
}
const answer = (text: string) => ({ text, toolCalls: [], usage: { tokensIn: 11, tokensOut: 7 } });

describe('本机合成试聊', () => {
  it('不能插入用户材料，发送一次后只留统计，重试替换同一项', () => withReplay(mockProvider, async repos => {
    seed(repos, '私人话题及其历史不能放入样本。');
    const input = job(repos);
    expect(ModelTrialRequestSchema.safeParse({ ...input, message: '额外材料' }).success).toBe(false);
    const receiver = vi.fn(async (_request: ChatRequest) => answer('修表铺里的钟还走得准吗？'));
    const signal = new AbortController().signal;
    const response = await runModelTrial(repos, input, signal, receiver);
    expect(receiver).toHaveBeenCalledTimes(1);
    expect(receiver.mock.calls[0]?.[0]).toMatchObject({
      messages: [{ role: 'user', content: trialCases.short.prompt }], tools: [], signal,
      maxTokens: trialOutputLimit, followRedirects: false,
    });
    expect(JSON.stringify(receiver.mock.calls)).not.toContain('私人话题');
    expect(response.record.result).toBe('received');
    expect(response.sample).toContain('准吗');
    await runModelTrial(repos, input, signal, receiver);
    expect(readTrials(repos)).toHaveLength(1);
    expect(repos.settings.getAll().modelTrials).not.toMatch(/修表铺|私人话题|fixture|offline\.invalid/);
    expect(repos.settings.getAll().defaultModelRef).toBeUndefined();
  }));

  it('只对逐项通过的示例记为符合，异常不覆盖已完成结果', () => withReplay(mockProvider, async repos => {
    const signal = new AbortController().signal;
    const run = (kind: TrialKind, text: string) => runModelTrial(repos, job(repos, kind), signal, async () => answer(text));
    expect((await run('structured', '{"label":{"color":"青"},"extra":"1"}')).record.result).toBe('mismatch');
    expect((await run('structured', '{"label":{"color":"青"}}')).record.result).toBe('matched');
    expect((await run('correction', '红色')).record.result).toBe('mismatch');
    expect((await run('correction', '蓝色')).record.result).toBe('matched');
    await expect(run('correction', 'fixture')).rejects.toThrow(/不能显示/);
    await expect(runModelTrial(repos, job(repos), signal, async () => { throw Error('private detail'); }))
      .rejects.toThrow(/未收到试聊回复/);
    expect(readTrials(repos).map(r => r.result)).toEqual(['matched', 'matched']);
  }));

  it('不发给未选择或过期的模型，取消和变更后的迟到结果不落库', () => withReplay(mockProvider, async repos => {
    const controller = new AbortController();
    const input = job(repos);
    const receiver = vi.fn(async () => answer('不会发送'));
    await expect(runModelTrial(repos, { ...input, modelId: 'other' }, controller.signal, receiver)).rejects.toThrow(/变化/);
    await expect(runModelTrial(repos, input, controller.signal, async () => {
      repos.sources.update('replay', { baseUrl: 'https://elsewhere.invalid' });
      return answer('已经过期');
    })).rejects.toThrow(/变化/);
    await expect(runModelTrial(repos, input, controller.signal, receiver)).rejects.toThrow(/变化/);
    expect(receiver).not.toHaveBeenCalled();
    await expect(runModelTrial(repos, job(repos), controller.signal, async () => {
      controller.abort();
      return answer('已经取消');
    })).rejects.toThrow(/停止/);
    expect(readTrials(repos)).toEqual([]);
  }));
});
