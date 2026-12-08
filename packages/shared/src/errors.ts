export const ERROR_MESSAGES = {
  BAD_REQUEST: '请求格式不正确',
  UNAUTHORIZED: '访问令牌无效，请重启应用',
  NOT_FOUND: '找不到请求的资源',
  FILE_NOT_FOUND: '文件不存在或无法访问',
  UNSUPPORTED_ENCODING: '这个编码无法解码该文件，请换一种编码',
  EMPTY_CONTENT: '文件内容为空',
  INVALID_TOKEN: '解析结果已过期，请重新选择文件',
  CHAPTER_COVERAGE: '章节区间没有完整覆盖正文',
  INVALID_CHAPTERS: '章节操作不合法',
  DB_ERROR: '本地数据读写失败',
  INTERNAL: '服务内部错误',
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    detail?: unknown;
  };
}

export function errorMessage(code: ErrorCode, fallback?: string): string {
  return fallback ?? ERROR_MESSAGES[code];
}
