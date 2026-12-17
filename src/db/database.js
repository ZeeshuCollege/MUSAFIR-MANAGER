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

CREATE TABLE IF NOT EXISTS guild_vc_totals (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vc_ms INTEGER NOT NULL DEFAULT 0 CHECK (vc_ms >= 0),
  mute_ms INTEGER NOT NULL DEFAULT 0 CHECK (mute_ms >= 0),
  deaf_ms INTEGER NOT NULL DEFAULT 0 CHECK (deaf_ms >= 0),
  afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0),
  stream_ms INTEGER NOT NULL DEFAULT 0 CHECK (stream_ms >= 0),
  video_ms INTEGER NOT NULL DEFAULT 0 CHECK (video_ms >= 0),
  sessions INTEGER NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_vc_totals_rank
  ON guild_vc_totals (guild_id, vc_ms DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_vc_daily (
  guild_id TEXT NOT NULL,
  day_ist TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vc_ms INTEGER NOT NULL DEFAULT 0 CHECK (vc_ms >= 0),
  mute_ms INTEGER NOT NULL DEFAULT 0 CHECK (mute_ms >= 0),
  deaf_ms INTEGER NOT NULL DEFAULT 0 CHECK (deaf_ms >= 0),
  afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0),
  stream_ms INTEGER NOT NULL DEFAULT 0 CHECK (stream_ms >= 0),
  video_ms INTEGER NOT NULL DEFAULT 0 CHECK (video_ms >= 0),
  sessions INTEGER NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, day_ist, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_vc_daily_rank
  ON guild_vc_daily (guild_id, day_ist, vc_ms DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_vc_active_sessions (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  segment_start_ms INTEGER NOT NULL CHECK (segment_start_ms >= 0),
  is_muted INTEGER NOT NULL DEFAULT 0 CHECK (is_muted IN (0, 1)),
  is_deafened INTEGER NOT NULL DEFAULT 0 CHECK (is_deafened IN (0, 1)),
  is_afk INTEGER NOT NULL DEFAULT 0 CHECK (is_afk IN (0, 1)),
  is_streaming INTEGER NOT NULL DEFAULT 0 CHECK (is_streaming IN (0, 1)),
  is_video INTEGER NOT NULL DEFAULT 0 CHECK (is_video IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE TABLE IF NOT EXISTS guild_giveaways (
  id TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  prize TEXT NOT NULL,
  banner_url TEXT,
  winner_count INTEGER NOT NULL CHECK (winner_count >= 1 AND winner_count <= 50),
  ends_at_ms INTEGER NOT NULL CHECK (ends_at_ms > 0),
  ended_at_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  winners_json TEXT NOT NULL DEFAULT '[]',
  reroll_count INTEGER NOT NULL DEFAULT 0 CHECK (reroll_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_giveaways_guild_msg
  ON guild_giveaways (guild_id, message_id);

CREATE INDEX IF NOT EXISTS idx_giveaways_due
  ON guild_giveaways (status, ends_at_ms);

CREATE TABLE IF NOT EXISTS guild_giveaway_entries (
  giveaway_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  entered_at_ms INTEGER NOT NULL CHECK (entered_at_ms > 0),
  PRIMARY KEY (giveaway_id, user_id),
  FOREIGN KEY (giveaway_id) REFERENCES guild_giveaways (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lotteries (
  id TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  vc_channel_id TEXT,
  blueprint_id TEXT,
  event_meta_json TEXT,
  host_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  started_at_ms INTEGER NOT NULL CHECK (started_at_ms > 0),
  ended_at_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_settings (
  guild_id TEXT NOT NULL PRIMARY KEY,
  vc_channel_id TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lottery_one_active
  ON guild_lotteries (guild_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_lottery_guild_latest
  ON guild_lotteries (guild_id, started_at_ms DESC);

CREATE TABLE IF NOT EXISTS guild_lottery_tickets (
  lottery_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  delivery_method TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_method IN ('pending', 'dm', 'thread')),
  thread_id TEXT,
  claimed_at_ms INTEGER NOT NULL CHECK (claimed_at_ms > 0),
  PRIMARY KEY (lottery_id, user_id),
  UNIQUE (lottery_id, ticket_number),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_winners (
  lottery_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 1 AND position <= 50),
  user_id TEXT NOT NULL,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  reroll_count INTEGER NOT NULL DEFAULT 0 CHECK (reroll_count >= 0),
  drawn_at_ms INTEGER NOT NULL CHECK (drawn_at_ms > 0),
  PRIMARY KEY (lottery_id, position),
  UNIQUE (lottery_id, user_id),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_ticket_blueprints (
  lottery_id TEXT NOT NULL PRIMARY KEY,
  image_png BLOB NOT NULL,
  details_json TEXT NOT NULL,
  image_sha256 TEXT NOT NULL,
  details_sha256 TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms > 0),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;
`;

function ensureColumns(db, tableName, columnDefs) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name));
  for (const [colName, colSql] of columnDefs) {
    if (!existing.has(colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colSql};`);
    }
  }
}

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
    ensureColumns(db, 'guild_vc_totals', [['afk_ms', 'afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0)']]);
    ensureColumns(db, 'guild_vc_daily', [['afk_ms', 'afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0)']]);
    ensureColumns(db, 'guild_vc_active_sessions', [
      ['is_afk', 'is_afk INTEGER NOT NULL DEFAULT 0 CHECK (is_afk IN (0, 1))'],
    ]);
    ensureColumns(db, 'guild_giveaways', [['banner_url', 'banner_url TEXT']]);
    ensureColumns(db, 'guild_lotteries', [
      ['vc_channel_id', 'vc_channel_id TEXT'],
      ['blueprint_id', 'blueprint_id TEXT'],
      ['event_meta_json', 'event_meta_json TEXT'],
    ]);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.close();
    throw err;
  }

  return db;
}
