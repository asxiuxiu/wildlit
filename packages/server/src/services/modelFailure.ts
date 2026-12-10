import type { Repos } from '@inkframe/db';
import { ProviderError } from '../providers/errors';

/** 密钥读不出时，所有调用模型的入口给同一句中文提示，并点名是哪个来源 */
export function secretUnreadableMessage(repos: Repos, sourceId: string | undefined): string {
  const name = sourceId ? repos.sources.get(sourceId)?.name : undefined;
  return `无法读取${name ? `「${name}」的` : '模型'} API Key：请到「设置 · 模型来源」重新填写后重试`;
}

/** 解密失败的原始报错（含 Electron safeStorage 的英文）不外露，统一归为 SECRET_UNAVAILABLE */
export function isSecretError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message === 'SECRET_UNAVAILABLE' || /decrypt|safeStorage|secret IPC/i.test(error.message);
}

export function modelFailure(repos: Repos, error: unknown, sourceId?: string): { code: string; message: string } {
  if (error instanceof ProviderError) return { code: error.code, message: error.message };
  if (isSecretError(error)) return { code: 'SECRET_UNAVAILABLE', message: secretUnreadableMessage(repos, sourceId) };
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) };
}
