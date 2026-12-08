CREATE TABLE book (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  source_path    TEXT,
  source_sha256  TEXT NOT NULL,
  source_charset TEXT NOT NULL,
  char_count     INTEGER NOT NULL,
  imported_at    TEXT NOT NULL
);

-- 一本书一行，永不 UPDATE。重切章节不碰这张表。
CREATE TABLE content (
  book_id TEXT PRIMARY KEY REFERENCES book(id) ON DELETE CASCADE,
  text    TEXT NOT NULL
);

CREATE TRIGGER content_no_update
BEFORE UPDATE ON content
BEGIN
  SELECT RAISE(ABORT, 'content is immutable');
END;

-- 全书单调递增，永不复用。id 就是「位置」的权威。
CREATE TABLE block (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  "offset" INTEGER NOT NULL,
  length  INTEGER NOT NULL,
  kind    TEXT NOT NULL CHECK (kind IN ('paragraph', 'heading', 'blank')),
  UNIQUE (book_id, "offset")
);

CREATE INDEX idx_block_book ON block(book_id);

-- 章节只是区间。start_block / end_block 都含端点。
CREATE TABLE chapter (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL,
  title       TEXT NOT NULL,
  start_block INTEGER NOT NULL,
  end_block   INTEGER NOT NULL,
  source      TEXT NOT NULL,
  confidence  REAL NOT NULL DEFAULT 1,
  volume      TEXT NOT NULL DEFAULT '',
  UNIQUE (book_id, ordinal)
);

CREATE INDEX idx_chapter_book ON chapter(book_id);

-- 重切历史只存区间快照
CREATE TABLE chapter_revision (
  id         TEXT PRIMARY KEY,
  book_id    TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  payload    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE read_position (
  book_id         TEXT PRIMARY KEY REFERENCES book(id) ON DELETE CASCADE,
  chapter_ordinal INTEGER NOT NULL,
  block_id        INTEGER NOT NULL,
  offset_in_block INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT NOT NULL
);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 只做子串检索：trigram 原生支持 CJK；2 字查询在仓储层降级为 LIKE。
CREATE VIRTUAL TABLE block_fts USING fts5(
  text,
  content = '',
  tokenize = 'trigram',
  contentless_delete = 1
);
