ALTER TABLE scores ADD COLUMN playId TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS scores_play_id
  ON scores (playId);
