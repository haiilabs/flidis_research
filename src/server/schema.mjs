export const SCHEMA_VERSION = 6;

export const MIGRATIONS = [
  {
    version: 1,
    name: 'initial-local-sqlite-schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        params_json TEXT NOT NULL,
        summary_json TEXT,
        scenario_id TEXT GENERATED ALWAYS AS (json_extract(params_json, '$.scenarioId')) VIRTUAL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_scenario_id ON sessions(scenario_id);

      CREATE TABLE IF NOT EXISTS tracking_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t REAL NOT NULL,
        sample_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tracking_session_id ON tracking_samples(session_id);
      CREATE INDEX IF NOT EXISTS idx_tracking_session_t ON tracking_samples(session_id, t);

      CREATE TABLE IF NOT EXISTS data_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t_confirm REAL,
        event_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_data_entries_session_id ON data_entries(session_id);
      CREATE INDEX IF NOT EXISTS idx_data_entries_session_t_confirm ON data_entries(session_id, t_confirm);

      CREATE TABLE IF NOT EXISTS task_intervals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t REAL NOT NULL,
        event_type TEXT NOT NULL,
        callout_id TEXT,
        event_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_task_intervals_session_id ON task_intervals(session_id);
      CREATE INDEX IF NOT EXISTS idx_task_intervals_session_t ON task_intervals(session_id, t);

      CREATE TABLE IF NOT EXISTS assessments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        assessment_type TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        result_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_assessments_session_id ON assessments(session_id);
      CREATE INDEX IF NOT EXISTS idx_assessments_type ON assessments(assessment_type);

      CREATE TABLE IF NOT EXISTS pattern_log_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        pattern_id TEXT NOT NULL,
        t REAL NOT NULL,
        kind TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_pattern_log_session_id ON pattern_log_entries(session_id);
      CREATE INDEX IF NOT EXISTS idx_pattern_log_execution_id ON pattern_log_entries(execution_id);
      CREATE INDEX IF NOT EXISTS idx_pattern_log_kind ON pattern_log_entries(kind);
      CREATE INDEX IF NOT EXISTS idx_pattern_log_session_t ON pattern_log_entries(session_id, t);
      CREATE INDEX IF NOT EXISTS idx_pattern_log_pattern_kind ON pattern_log_entries(pattern_id, kind);

      CREATE TABLE IF NOT EXISTS scenarios (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        last_modified_at TEXT NOT NULL,
        params_json TEXT NOT NULL,
        scenario_type TEXT GENERATED ALWAYS AS (json_extract(params_json, '$.scenarioType')) VIRTUAL
      );
      CREATE INDEX IF NOT EXISTS idx_scenarios_type ON scenarios(scenario_type);
      CREATE INDEX IF NOT EXISTS idx_scenarios_last_modified ON scenarios(last_modified_at);
    `,
  },
  {
    version: 2,
    name: 'gaze-samples',
    sql: `
      CREATE TABLE IF NOT EXISTS gaze_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t REAL NOT NULL,
        sample_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_gaze_session_id ON gaze_samples(session_id);
      CREATE INDEX IF NOT EXISTS idx_gaze_session_t ON gaze_samples(session_id, t);
    `,
  },
  {
    version: 3,
    name: 'sessions-participant-id',
    // VIRTUAL, not STORED: SQLite's ALTER TABLE cannot add STORED generated
    // columns. VIRTUAL is indexable (the index materialises the computed
    // values) and matches the scenario_id convention from migration v1.
    sql: `
      ALTER TABLE sessions ADD COLUMN participant_id TEXT
        GENERATED ALWAYS AS (json_extract(params_json, '$.participantId')) VIRTUAL;
      CREATE INDEX IF NOT EXISTS idx_sessions_participant_id ON sessions(participant_id);
    `,
  },
  {
    version: 4,
    name: 'experiment-runs',
    sql: `
      CREATE TABLE IF NOT EXISTS experiment_runs (
        id                  TEXT PRIMARY KEY,
        participant_id      TEXT NOT NULL,
        status              TEXT NOT NULL,
        modality_order_json TEXT NOT NULL,
        trial_sequence_json TEXT NOT NULL,
        ranking_json        TEXT,
        created_at          TEXT NOT NULL,
        completed_at        TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_experiment_runs_status ON experiment_runs(status);

      ALTER TABLE sessions ADD COLUMN run_id TEXT
        GENERATED ALWAYS AS (json_extract(params_json, '$.runId')) VIRTUAL;
      CREATE INDEX IF NOT EXISTS idx_sessions_run_id ON sessions(run_id);
    `,
  },
  {
    version: 5,
    name: 'recognizer-events',
    sql: `
      CREATE TABLE IF NOT EXISTS recognizer_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t REAL NOT NULL,
        event_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_recognizer_session_id ON recognizer_events(session_id);
      CREATE INDEX IF NOT EXISTS idx_recognizer_session_t ON recognizer_events(session_id, t);
    `,
  },
  {
    version: 6,
    name: 'recognizer-events-fk-cascade',
    sql: `
      CREATE TABLE IF NOT EXISTS recognizer_events_v6 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        t REAL NOT NULL,
        event_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );
      INSERT INTO recognizer_events_v6 (id, session_id, t, event_json)
        SELECT r.id, r.session_id, r.t, r.event_json
        FROM recognizer_events r
        INNER JOIN sessions s ON s.id = r.session_id;
      DROP TABLE recognizer_events;
      ALTER TABLE recognizer_events_v6 RENAME TO recognizer_events;
      CREATE INDEX IF NOT EXISTS idx_recognizer_session_id ON recognizer_events(session_id);
      CREATE INDEX IF NOT EXISTS idx_recognizer_session_t ON recognizer_events(session_id, t);
    `,
  },
];
