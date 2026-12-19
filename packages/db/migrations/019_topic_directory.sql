-- 直接索引已有话题元数据。导入、同步和删除与普通保存一样由 SQLite 原子维护。
CREATE INDEX IF NOT EXISTS topic_directory ON topic(
  updated_at DESC, id DESC, revision,
  json_extract(content,'$.archived'), json_extract(content,'$.purpose'),
  json_extract(content,'$.paused'), json_extract(content,'$.title'),
  json_extract(content,'$.planId'), json_array_length(content,'$.branches')
);
CREATE INDEX IF NOT EXISTS topic_recall_active ON topic(id)
  WHERE json_extract(content,'$.archived')=0 AND json_extract(content,'$.paused')=0
    AND json_extract(content,'$.purpose')='collect';
