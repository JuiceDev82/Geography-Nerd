CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  mode TEXT NOT NULL CHECK (mode IN ('countries', 'flags', 'birds', 'maps', 'animals')),
  correct INTEGER NOT NULL CHECK (correct BETWEEN 0 AND 196),
  total INTEGER NOT NULL CHECK (total BETWEEN 1 AND 196),
  incorrect INTEGER NOT NULL CHECK (incorrect >= 0),
  elapsedSeconds INTEGER NOT NULL CHECK (elapsedSeconds BETWEEN 0 AND 31536000),
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS scores_mode_created_at
  ON scores (mode, createdAt);
