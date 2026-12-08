export type DomainErrorCode =
  | 'INVALID_CHAPTERS'
  | 'CHAPTER_COVERAGE'
  | 'INVALID_BLOCK_RANGE'
  | 'UNSUPPORTED_CHARSET'
  | 'EMPTY_CONTENT';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly detail?: unknown;

  constructor(code: DomainErrorCode, message: string, detail?: unknown) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.detail = detail;
  }
}
