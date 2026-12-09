-- S1: 模型来源（元数据，API Key 在 Electron safeStorage 管理的 secrets/ 目录）
CREATE TABLE source (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  protocol     TEXT NOT NULL,
  base_url     TEXT NOT NULL,
  models       TEXT NOT NULL,
  last_test    TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE INDEX idx_source_updated ON source(updated_at);
