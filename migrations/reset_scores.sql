DROP TABLE IF EXISTS scores;

CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  mode TEXT NOT NULL CHECK (mode IN ('countries', 'flags', 'birds', 'maps', 'animals')),
  correct INTEGER NOT NULL CHECK (correct BETWEEN 0 AND 196),
  total INTEGER NOT NULL CHECK (total BETWEEN 1 AND 196),
  incorrect INTEGER NOT NULL CHECK (incorrect BETWEEN 0 AND 1000000),
  elapsedSeconds INTEGER NOT NULL CHECK (elapsedSeconds BETWEEN 0 AND 31536000),
  playId TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL,
  CHECK (correct <= total)
);

CREATE INDEX scores_mode_created_at
  ON scores (mode, createdAt);
