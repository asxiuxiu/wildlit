-- 一次对话独立于旧记录和手写构思。设备授权只保存在本机 settings。
CREATE TABLE topic (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision > 0),
  content TEXT NOT NULL CHECK (json_valid(content)),
  updated_at TEXT NOT NULL
);
CREATE INDEX topic_recent ON topic(updated_at DESC);
-- 删除标记没有原文。离线设备合并时再次执行清理。
CREATE TABLE topic_erasure (
  id TEXT PRIMARY KEY,
  purge INTEGER NOT NULL CHECK (purge IN (0,1))
);
