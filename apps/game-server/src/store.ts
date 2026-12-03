import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/**
 * SQLite 持久化（better-sqlite3，WAL）。
 *
 * - `snapshot`：引擎完整狀態（單列覆寫），啟動時用來還原。玩家只存 token 雜湊。
 * - `draws`、`claims`：只增不改的稽核紀錄（快照內的提交紀錄有筆數上限，這裡保留完整歷史）。
 *
 * 每次 `write()` 都是單一交易：快照與稽核列一起提交。
 */
export interface DrawRow {
  roundId: string;
  seq: number;
  number: number;
  by: 'player' | 'system';
  stopperPlayerId?: string;
  spinId: string;
  stopIndex?: number;
  clamped: boolean;
  at: number;
}

export interface ClaimRow {
  roundId: string | null;
  playerId: string;
  ok: boolean;
  reason?: string;
  rank?: number;
  code?: string;
  lines?: number;
  at: number;
}

export interface WriteBatch {
  snapshotJson?: string;
  draws?: DrawRow[];
  claims?: ClaimRow[];
  at: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  json TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS draws (
  round_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  number INTEGER NOT NULL,
  drawn_by TEXT NOT NULL,
  stopper_player_id TEXT,
  spin_id TEXT NOT NULL,
  stop_index INTEGER,
  clamped INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (round_id, seq)
);
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id TEXT,
  player_id TEXT NOT NULL,
  ok INTEGER NOT NULL,
  reason TEXT,
  rank INTEGER,
  code TEXT,
  lines INTEGER,
  at INTEGER NOT NULL
);
`;

export class Store {
  private readonly db: Database.Database;
  private readonly upsertSnapshot: Database.Statement;
  private readonly insertDraw: Database.Statement;
  private readonly insertClaim: Database.Statement;
  private readonly writeTx: (b: WriteBatch) => void;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    // FULL：每次交易 fsync；寫入頻率已由伺服器端合併控制，換取斷電時不遺失已確認的開號/得獎
    this.db.pragma('synchronous = FULL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA);

    this.upsertSnapshot = this.db.prepare(
      'INSERT INTO snapshot (id, json, at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, at = excluded.at',
    );
    this.insertDraw = this.db.prepare(
      `INSERT OR REPLACE INTO draws (round_id, seq, number, drawn_by, stopper_player_id, spin_id, stop_index, clamped, at)
       VALUES (@roundId, @seq, @number, @by, @stopperPlayerId, @spinId, @stopIndex, @clamped, @at)`,
    );
    this.insertClaim = this.db.prepare(
      `INSERT INTO claims (round_id, player_id, ok, reason, rank, code, lines, at)
       VALUES (@roundId, @playerId, @ok, @reason, @rank, @code, @lines, @at)`,
    );
    this.writeTx = this.db.transaction((b: WriteBatch) => {
      for (const d of b.draws ?? []) {
        this.insertDraw.run({
          roundId: d.roundId,
          seq: d.seq,
          number: d.number,
          by: d.by,
          stopperPlayerId: d.stopperPlayerId ?? null,
          spinId: d.spinId,
          stopIndex: d.stopIndex ?? null,
          clamped: d.clamped ? 1 : 0,
          at: d.at,
        });
      }
      for (const c of b.claims ?? []) {
        this.insertClaim.run({
          roundId: c.roundId,
          playerId: c.playerId,
          ok: c.ok ? 1 : 0,
          reason: c.reason ?? null,
          rank: c.rank ?? null,
          code: c.code ?? null,
          lines: c.lines ?? null,
          at: c.at,
        });
      }
      if (b.snapshotJson !== undefined) this.upsertSnapshot.run(b.snapshotJson, b.at);
    });
  }

  loadSnapshot(): { json: string; at: number } | null {
    const row = this.db.prepare('SELECT json, at FROM snapshot WHERE id = 1').get() as { json: string; at: number } | undefined;
    return row ?? null;
  }

  write(batch: WriteBatch): void {
    this.writeTx(batch);
  }

  countRows(table: 'draws' | 'claims'): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  }

  close(): void {
    this.db.close();
  }
}
