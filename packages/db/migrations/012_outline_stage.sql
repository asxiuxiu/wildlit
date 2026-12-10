CREATE TABLE outline_stage (
  book_id TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  chapter_from INTEGER NOT NULL,
  chapter_to INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (book_id, chapter_from, chapter_to)
);
