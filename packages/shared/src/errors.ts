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
  STALE_WRITE: '该节点已被修改',
  NO_MODEL: '还没有可用的默认模型',
  UNRESOLVED_QUOTE: '这段文字没有在原文中唯一定位到',
  PREFILL_REJECTED: '作答区必须从空白开始，不接受预填内容',
  ATTEMPT_LOCKED: '这一轮已经提交，不能再修改',
  NOT_IMPLEMENTED: '这种产物类型尚未实现',
  ATTEMPT_FROZEN: '这一轮已定稿：要修改请基于它新建一轮',
  ATTEMPT_CLOSED: '这一轮已关闭，只能查看',
  ATTEMPT_EDITING: '还有一轮正在编辑：先提交或定稿它',
  EXERCISE_CLOSED: '这个练习已结束，只能查看',
  METHOD_INCOMPLETE: '方法还缺必填项',
  RESTORE_TARGET: '恢复只能放到一个新的空目录，不能覆盖当前工作区',
  BACKUP_INVALID: '备份文件无效或已损坏',
  IMPORT_CONFLICT: '导入的数据和当前工作区里已有的内容重复',
  WORKSPACE_CORRUPT: '工作区数据库已损坏',
  WORKSPACE_TOO_NEW: '这个工作区来自更新版本的墨构，请升级后再打开',
  ECONNREFUSED: '连接被拒绝。确认地址正确，且该服务正在运行。',
  ENOTFOUND: '无法解析该地址。检查域名拼写或网络代理。',
  TIMEOUT: '连接超时。可能是网络慢或服务无响应。',
  AUTH_401: '密钥无效或没有权限。请重新填写 API Key。',
  MODEL_404: '该模型在此来源不可用。先获取模型列表再选。',
  RATE_429: '请求过于频繁或额度不足。稍后再试。',
  BAD_RESPONSE: '返回格式不符合所选协议。该来源可能不支持此协议，请检查协议与地址是否匹配。',
  NETWORK: '网络异常。检查代理或防火墙。',
  SOURCE_NOT_FOUND: '模型来源不存在或已删除',
  SECRET_UNAVAILABLE: '系统安全存储不可用，无法保存密钥',
  SYNC_NOT_CONNECTED: '还没有开启同步',
  SYNC_STEP: '同步设置还没到这一步，请按向导顺序操作',
  SYNC_NO_APP: '这个版本没有配置 GitHub App，请使用个人访问令牌',
  SYNC_AUTH: 'GitHub 授权已失效，请重新连接',
  SYNC_REPO_ACCESS: '无法访问这个仓库，检查授权或重新选择',
  SYNC_REPO_PUBLIC: '同步仓库必须是私有仓库',
  SYNC_OFFLINE: '连不上 GitHub，稍后自动重试',
  SYNC_BAD_PASSPHRASE: '同步口令或恢复码不正确',
  SYNC_KEY_CHANGED: '同步口令已在其他设备更改，请输入新口令',
  SYNC_UPGRADE: '云端数据来自更新版本的墨构，升级后继续同步',
  SYNC_DECRYPT: '云端文件无法解密或已损坏',
  SYNC_BUSY: '正在同步，请稍候',
  SYNC_GITHUB: 'GitHub 返回了错误',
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
