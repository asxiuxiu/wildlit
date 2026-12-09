import { describe, expect, it } from 'vitest';
import { mapHttpStatus, mapNetworkError, providerError, ProviderError } from '../src/providers/errors';

describe('providers/errors', () => {
  it('mapHttpStatus 把 HTTP 状态映射到内部错误码', () => {
    expect(mapHttpStatus(401)?.code).toBe('AUTH_401');
    expect(mapHttpStatus(403)?.code).toBe('AUTH_401');
    expect(mapHttpStatus(404)?.code).toBe('MODEL_404');
    expect(mapHttpStatus(429)?.code).toBe('RATE_429');
    expect(mapHttpStatus(500)?.code).toBe('NETWORK');
    expect(mapHttpStatus(200)).toBeNull();
  });

  it('mapNetworkError 把 node fetch 错误映射到内部错误码', () => {
    expect(mapNetworkError({ code: 'ECONNREFUSED' }).code).toBe('ECONNREFUSED');
    expect(mapNetworkError({ code: 'ENOTFOUND' }).code).toBe('ENOTFOUND');
    expect(mapNetworkError({ code: 'EAI_AGAIN' }).code).toBe('ENOTFOUND');
    expect(mapNetworkError({ code: 'ETIMEDOUT' }).code).toBe('TIMEOUT');
    expect(mapNetworkError(Object.assign(new Error('aborted'), { name: 'AbortError' })).code).toBe('TIMEOUT');
    expect(mapNetworkError(new Error('unknown')).code).toBe('NETWORK');
  });

  it('每个错误码都有 retryable 标志和文案', () => {
    const codes = ['ECONNREFUSED', 'ENOTFOUND', 'TIMEOUT', 'AUTH_401', 'MODEL_404', 'RATE_429', 'BAD_RESPONSE', 'NETWORK'] as const;
    for (const code of codes) {
      const error = providerError(code);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error.code).toBe(code);
      expect(typeof error.retryable).toBe('boolean');
      expect(error.message.length).toBeGreaterThan(0);
    }
    expect(providerError('AUTH_401').retryable).toBe(false);
    expect(providerError('MODEL_404').retryable).toBe(false);
    expect(providerError('BAD_RESPONSE').retryable).toBe(false);
    expect(providerError('RATE_429').retryable).toBe(true);
    expect(providerError('TIMEOUT').retryable).toBe(true);
  });
});
