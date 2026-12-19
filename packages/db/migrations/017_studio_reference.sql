-- 参考板独立于对话上下文及同步、导出的白名单，随本地工作区备份。
CREATE TABLE studio_reference (
  topic_id TEXT NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  content TEXT NOT NULL CHECK (json_valid(content)),
  PRIMARY KEY (topic_id, id)
);
