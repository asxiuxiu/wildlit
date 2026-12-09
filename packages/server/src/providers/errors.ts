import { ERROR_MESSAGES } from '@inkframe/shared';

export type ProviderErrorCode =
  | 'ECONNREFUSED'
  | 'ENOTFOUND'
  | 'TIMEOUT'
  | 'AUTH_401'
  | 'MODEL_404'
  | 'RATE_429'
  | 'BAD_RESPONSE'
  | 'NETWORK';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;

  constructor(code: ProviderErrorCode, retryable: boolean, message?: string) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = retryable;
  }
}

const RETRYABLE: Record<ProviderErrorCode, boolean> = {
  ECONNREFUSED: true,
  ENOTFOUND: true,
  TIMEOUT: true,
  AUTH_401: false,
  MODEL_404: false,
  RATE_429: true,
  BAD_RESPONSE: false,
  NETWORK: true,
};

export function providerError(code: ProviderErrorCode): ProviderError {
  return new ProviderError(code, RETRYABLE[code]);
}

export function mapNetworkError(error: unknown): ProviderError {
  const code = (error as { code?: string })?.code;
  if (code === 'ECONNREFUSED') return providerError('ECONNREFUSED');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return providerError('ENOTFOUND');
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return providerError('TIMEOUT');
  if ((error as Error)?.name === 'AbortError' || (error as Error)?.name === 'TimeoutError') {
    return providerError('TIMEOUT');
  }
  return providerError('NETWORK');
}

export function mapHttpStatus(status: number): ProviderError | null {
  if (status === 401 || status === 403) return providerError('AUTH_401');
  if (status === 404) return providerError('MODEL_404');
  if (status === 429) return providerError('RATE_429');
  if (status >= 400) return providerError('NETWORK');
  return null;
}
