-- 多设备同步（docs/design/SYNC.md）。只存本机同步状态，不存令牌与密钥（在系统安全存储里）。

-- 键值：设备 ID、仓库、账号、开关、密钥指纹等
CREATE TABLE sync_kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 每个同步范围（global、book:<同步键>）上一次成功同步后的基线：行哈希、云端文件 blob sha 与 rev
CREATE TABLE sync_scope (
  scope       TEXT PRIMARY KEY,
  base        TEXT NOT NULL DEFAULT '{}',
  remote_sha  TEXT,
  rev         INTEGER NOT NULL DEFAULT 0,
  synced_at   TEXT
);

-- 本机书与同步键的对应。excluded=1：用户选了「只从这台电脑删除」，不再自动下载
CREATE TABLE sync_book (
  sync_key    TEXT PRIMARY KEY,
  book_id     TEXT UNIQUE,
  sha256      TEXT NOT NULL,
  excluded    INTEGER NOT NULL DEFAULT 0,
  conflict    TEXT,
  linked_at   TEXT NOT NULL
);

CREATE TABLE sync_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  ok         INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  ms         INTEGER NOT NULL,
  pushed     INTEGER NOT NULL DEFAULT 0,
  pulled     INTEGER NOT NULL DEFAULT 0,
  conflicts  INTEGER NOT NULL DEFAULT 0,
  code       TEXT,
  message    TEXT
);
