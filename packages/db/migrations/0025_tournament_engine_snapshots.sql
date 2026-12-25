CREATE TABLE IF NOT EXISTS tournament_engine_snapshots (
  engine_id varchar(64) PRIMARY KEY,
  status varchar(16) NOT NULL DEFAULT 'completed',
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_maps integer NOT NULL DEFAULT 0,
  total_matches integer NOT NULL DEFAULT 0,
  dataset_json jsonb NOT NULL,
  generated_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tournament_engine_snapshots_status_idx
  ON tournament_engine_snapshots (status);
