import { createClient, type Client, type InValue, type ResultSet, type Transaction } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { logEvent } from '@/lib/observability/logger';

const isServerless = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);

export interface DbExecutor {
  get<T = Record<string, unknown>>(sql: string, ...args: InValue[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...args: InValue[]): Promise<T[]>;
  run(sql: string, ...args: InValue[]): Promise<void>;
  exec(sql: string): Promise<void>;
}

export interface AppDb extends DbExecutor {
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  pragma(statement: string): Promise<unknown>;
  mode: 'turso' | 'local_file' | 'memory';
}

function rowToObject<T>(columns: string[], row: unknown): T {
  if (row && typeof row === 'object' && !Array.isArray(row)) {
    return row as T;
  }
  const obj: Record<string, unknown> = {};
  const arr = Array.isArray(row) ? row : [];
  for (let i = 0; i < columns.length; i++) {
    obj[columns[i]] = arr[i];
  }
  return obj as T;
}

function wrapExecutor(target: Pick<Client | Transaction, 'execute' | 'executeMultiple'>): DbExecutor {
  return {
    async get<T = Record<string, unknown>>(sql: string, ...args: InValue[]): Promise<T | undefined> {
      const rs: ResultSet = await target.execute({ sql, args });
      if (!rs.rows || rs.rows.length === 0) return undefined;
      return rowToObject<T>(rs.columns, rs.rows[0]);
    },
    async all<T = Record<string, unknown>>(sql: string, ...args: InValue[]): Promise<T[]> {
      const rs: ResultSet = await target.execute({ sql, args });
      return (rs.rows || []).map((r) => rowToObject<T>(rs.columns, r));
    },
    async run(sql: string, ...args: InValue[]): Promise<void> {
      await target.execute({ sql, args });
    },
    async exec(sql: string): Promise<void> {
      await target.executeMultiple(sql);
    },
  };
}

let cachedClient: Client | null = null;
let cachedAppDb: AppDb | null = null;
let cachedKey: string | null = null;
let schemaReadyPromise: Promise<void> | null = null;

function resolveDbConfig(): { url: string; authToken?: string; mode: AppDb['mode']; key: string } {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    return {
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN?.trim(),
      mode: 'turso',
      key: `turso:${tursoUrl}`,
    };
  }

  if (process.env.EPISTEME_DB_PATH === ':memory:') {
    return { url: ':memory:', mode: 'memory', key: 'memory' };
  }

  const targetPath =
    process.env.EPISTEME_DB_PATH ||
    path.join(isServerless ? '/tmp' : path.join(process.cwd(), 'data'), 'learningpath.db');

  if (isServerless) {
    logEvent('warn', 'TURSO_DATABASE_URL not set in serverless environment; using ephemeral /tmp SQLite');
    const seedPath = path.join(process.cwd(), 'data', 'learningpath.db');
    if (fs.existsSync(seedPath) && !fs.existsSync(/*turbopackIgnore: true*/ targetPath)) {
      try {
        fs.copyFileSync(seedPath, /*turbopackIgnore: true*/ targetPath);
      } catch (e) {
        logEvent('warn', 'Could not copy seed database to /tmp', { error: String(e) });
      }
    }
  } else {
    const dbDir = path.dirname(targetPath);
    if (!fs.existsSync(/*turbopackIgnore: true*/ dbDir)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ dbDir, { recursive: true });
    }
  }

  return {
    url: pathToFileURL(targetPath).href,
    mode: 'local_file',
    key: `file:${targetPath}`,
  };
}

export function resetDbForTests(): void {
  if (cachedClient) {
    try {
      cachedClient.close();
    } catch {
      // ignore close errors
    }
  }
  cachedClient = null;
  cachedAppDb = null;
  cachedKey = null;
  schemaReadyPromise = null;
}

export async function getJournalMode(): Promise<string> {
  try {
    const db = await getDb();
    if (db.mode === 'turso') return 'WAL (Turso Remote)';
    const row = await db.get<{ journal_mode?: string }>('PRAGMA journal_mode');
    return row?.journal_mode ? String(row.journal_mode).toUpperCase() : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

async function initSchema(client: Client, mode: AppDb['mode']): Promise<void> {
  if (mode !== 'turso') {
    try {
      await client.execute('PRAGMA journal_mode = WAL');
      await client.execute('PRAGMA busy_timeout = 10000');
      await client.execute('PRAGMA synchronous = NORMAL');
    } catch {
      // Ignore pragma failures on in-memory or restricted targets
    }
  }

  try {
    await client.execute('PRAGMA foreign_keys = ON');
  } catch {
    // Some remote HTTP replicas ignore foreign_keys pragma
  }

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      owner_id TEXT,
      label TEXT NOT NULL,
      goal TEXT NOT NULL,
      level TEXT NOT NULL,
      weekly_hours INTEGER NOT NULL,
      horizon_weeks INTEGER NOT NULL,
      total_hours INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      test_case TEXT,
      source TEXT DEFAULT 'rule_based',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS weeks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      week_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      hours_allocated REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY,
      week_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      platform TEXT NOT NULL,
      is_free INTEGER NOT NULL DEFAULT 1,
      link_status TEXT NOT NULL DEFAULT 'unchecked',
      link_checked_at TEXT,
      link_http_status INTEGER,
      classification_reason TEXT,
      replaced_by TEXT,
      replacement_reason TEXT,
      discovery_method TEXT DEFAULT 'curated_repository',
      free_confidence REAL DEFAULT 1.0,
      dom_evidence TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (week_id) REFERENCES weeks(id),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS actions (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      description TEXT NOT NULL,
      proposed_data TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_approval',
      approved_at TEXT,
      executed_at TEXT,
      idempotency_key TEXT UNIQUE,
      mock_execution INTEGER NOT NULL DEFAULT 0,
      execution_mode TEXT DEFAULT 'live_automated_dispatch',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS test_results (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      tc_id TEXT NOT NULL,
      scenario TEXT NOT NULL,
      expected TEXT NOT NULL,
      actual TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      evidence TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS learning_checkpoints (
      id TEXT PRIMARY KEY,
      week_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      week_number INTEGER NOT NULL,
      phase TEXT NOT NULL,
      milestone_title TEXT NOT NULL,
      deliverable TEXT NOT NULL,
      verification_rubric TEXT,
      is_completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      learner_notes TEXT,
      verification_score INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (week_id) REFERENCES weeks(id),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS enrollment_records (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      action_id TEXT,
      platform TEXT NOT NULL,
      course_title TEXT NOT NULL,
      course_url TEXT NOT NULL,
      enrollment_mode TEXT NOT NULL,
      enrollment_status TEXT NOT NULL,
      confirmation_token TEXT,
      direct_access_url TEXT,
      execution_notes TEXT,
      executed_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS organizer_audit_logs (
      id TEXT PRIMARY KEY,
      suite_name TEXT NOT NULL,
      policy TEXT NOT NULL,
      total_checks INTEGER NOT NULL,
      passed_checks INTEGER NOT NULL,
      pass_rate_percentage INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      audit_hash TEXT NOT NULL,
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS url_cache (
      url TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      http_status INTEGER,
      is_free INTEGER NOT NULL DEFAULT 0,
      classification_reason TEXT,
      checked_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      certificate_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE,
      goal TEXT NOT NULL,
      learner_title TEXT NOT NULL,
      verification_hash TEXT NOT NULL,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_sync_codes (
      code_hash TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );
  `);

  const ensureColumn = async (table: string, column: string, definition: string) => {
    const rs = await client.execute(`PRAGMA table_info(${table})`);
    const cols = rs.rows.map((r) => rowToObject<{ name: string }>(rs.columns, r));
    if (!cols.some((c) => c.name === column)) {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  await ensureColumn('runs', 'owner_id', 'TEXT');
  await ensureColumn('runs', 'source', `TEXT DEFAULT 'rule_based'`);
  await ensureColumn('resources', 'classification_reason', 'TEXT');
  await ensureColumn('resources', 'discovery_method', `TEXT DEFAULT 'curated_repository'`);
  await ensureColumn('resources', 'free_confidence', 'REAL DEFAULT 1.0');
  await ensureColumn('resources', 'dom_evidence', 'TEXT');
  await ensureColumn('actions', 'mock_execution', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('actions', 'execution_mode', `TEXT DEFAULT 'live_automated_dispatch'`);

  await client.executeMultiple(`
    CREATE INDEX IF NOT EXISTS idx_runs_owner_id ON runs(owner_id);
    CREATE INDEX IF NOT EXISTS idx_weeks_run_id ON weeks(run_id);
    CREATE INDEX IF NOT EXISTS idx_resources_run_id ON resources(run_id);
    CREATE INDEX IF NOT EXISTS idx_resources_week_id ON resources(week_id);
    CREATE INDEX IF NOT EXISTS idx_actions_run_id ON actions(run_id);
    CREATE INDEX IF NOT EXISTS idx_checkpoints_run_id ON learning_checkpoints(run_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_run_id ON enrollment_records(run_id);
    CREATE INDEX IF NOT EXISTS idx_url_cache_expires ON url_cache(expires_at);
    CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits(reset_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_sync_expires ON workspace_sync_codes(expires_at);
  `);

  try {
    const vRs = await client.execute('PRAGMA user_version');
    const vRow = vRs.rows[0] ? rowToObject<{ user_version?: number }>(vRs.columns, vRs.rows[0]) : undefined;
    if (Number(vRow?.user_version || 0) < 2) {
      await client.execute('PRAGMA user_version = 2');
    }
  } catch {
    // Remote Turso instances may restrict user_version pragma
  }
}

export async function getDb(): Promise<AppDb> {
  const cfg = resolveDbConfig();
  if (cachedAppDb && cachedKey === cfg.key && schemaReadyPromise) {
    await schemaReadyPromise;
    return cachedAppDb;
  }

  if (cachedKey && cachedKey !== cfg.key) {
    resetDbForTests();
  }

  if (!cachedClient) {
    cachedClient = createClient({
      url: cfg.url,
      authToken: cfg.authToken,
      timeout: cfg.mode === 'local_file' ? 10000 : undefined,
    });
    cachedKey = cfg.key;
  }

  if (!schemaReadyPromise) {
    schemaReadyPromise = initSchema(cachedClient, cfg.mode).catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;

  if (!cachedAppDb) {
    const client = cachedClient;
    const base = wrapExecutor(client);
    cachedAppDb = {
      ...base,
      mode: cfg.mode,
      async pragma(statement: string): Promise<unknown> {
        const rs = await client.execute(`PRAGMA ${statement}`);
        return rs.rows[0] ? rowToObject(rs.columns, rs.rows[0]) : undefined;
      },
      async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
        const tx = await client.transaction('write');
        try {
          const result = await fn(wrapExecutor(tx));
          await tx.commit();
          return result;
        } catch (err) {
          try {
            await tx.rollback();
          } catch {
            // ignore rollback errors
          }
          throw err;
        } finally {
          tx.close();
        }
      },
    };
  }

  return cachedAppDb;
}

export type Run = {
  id: string;
  owner_id?: string | null;
  label: string;
  goal: string;
  level: string;
  weekly_hours: number;
  horizon_weeks: number;
  total_hours: number;
  status: string;
  test_case: string | null;
  source?: string;
  created_at: string;
  updated_at: string;
};

export type Week = {
  id: string;
  run_id: string;
  week_number: number;
  title: string;
  description: string;
  hours_allocated: number;
  status: string;
  created_at: string;
};

export type Resource = {
  id: string;
  week_id: string;
  run_id: string;
  title: string;
  url: string;
  platform: string;
  is_free: number;
  link_status: string;
  link_checked_at: string | null;
  link_http_status: number | null;
  classification_reason: string | null;
  replaced_by: string | null;
  replacement_reason: string | null;
  discovery_method?: string | null;
  free_confidence?: number | null;
  dom_evidence?: string | null;
  created_at: string;
};

export type Action = {
  id: string;
  run_id: string;
  action_type: string;
  description: string;
  proposed_data: string;
  status: string;
  approved_at: string | null;
  executed_at: string | null;
  idempotency_key: string | null;
  mock_execution?: number;
  execution_mode?: string;
  created_at: string;
};

export type TestResult = {
  id: string;
  run_id: string;
  tc_id: string;
  scenario: string;
  expected: string;
  actual: string | null;
  status: string;
  evidence: string | null;
  created_at: string;
};

export type DbCheckpoint = {
  id: string;
  week_id: string;
  run_id: string;
  week_number: number;
  phase: string;
  milestone_title: string;
  deliverable: string;
  verification_rubric: string | null;
  is_completed: number;
  completed_at: string | null;
  learner_notes: string | null;
  verification_score: number | null;
  created_at: string;
};

export type DbEnrollmentRecord = {
  id: string;
  run_id: string;
  action_id: string | null;
  platform: string;
  course_title: string;
  course_url: string;
  enrollment_mode: string;
  enrollment_status: string;
  confirmation_token: string | null;
  direct_access_url: string | null;
  execution_notes: string | null;
  executed_at: string;
};
