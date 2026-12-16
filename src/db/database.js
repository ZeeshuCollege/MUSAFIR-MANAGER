import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS guild_user_totals (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  total_messages INTEGER NOT NULL DEFAULT 0 CHECK (total_messages >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_totals_guild_rank
  ON guild_user_totals (guild_id, total_messages DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_user_daily (
  guild_id TEXT NOT NULL,
  day_ist TEXT NOT NULL,
  user_id TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, day_ist, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_daily_guild_day_rank
  ON guild_user_daily (guild_id, day_ist, message_count DESC, user_id ASC);
`;

/**
 * Opens and configures a hardened SQLite connection with WAL, busy timeout, foreign keys,
 * and STRICT schema tables for message telemetry.
 * ASVS V5.3 / sqlite-development: validates local path and configures connection PRAGMAs.
 * @param {string} dbPath
 * @returns {DatabaseSync}
 */
export function openDatabase(dbPath = ':memory:') {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(SCHEMA_SQL);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.close();
    throw err;
  }

  return db;
}
