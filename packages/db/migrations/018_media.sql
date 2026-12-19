-- 本机预览随工作区备份及世界删除。同步和文字导出均不包含生成请求或二进制内容。
CREATE TABLE media_asset (
  topic_id TEXT NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  content TEXT NOT NULL CHECK (json_valid(content)),
  payload BLOB NOT NULL CHECK (length(payload) BETWEEN 1 AND 67108864),
  PRIMARY KEY (topic_id, id)
);
