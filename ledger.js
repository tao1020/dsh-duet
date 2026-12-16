import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function excerpt(value, limit = 500) {
  return String(value ?? '')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, '[redacted]')
    .replace(
      /(?:bearer\s+|(?:api[_-]?key|secret|token|password|authorization|cookie)\s*[:=]\s*)[^\n]+/gi,
      '[redacted]',
    )
    .replace(/(?:gh[pousr]_|sk-|AKIA)[\w-]{12,}/g, '[redacted]')
    .slice(0, limit)
}
export function usageOf(event) {
  if (!['assistant/message', 'assistant/attempt'].includes(event.type)) return undefined
  const u = event.data.usage ?? event.data.stream?.findLast((b) => b.chunk?.type === 'usage')?.chunk.usage
  if (!u) return null
  const counts = [u.inputTokens, u.outputTokens, u.cacheReadTokens ?? 0, u.cacheWriteTokens ?? 0]
  return counts.every((x) => Number.isSafeInteger(x) && x >= 0) ? counts.reduce((a, b) => a + b, 0) : null
}

export class Ledger {
  constructor(home) {
    if (home) mkdirSync(join(home, 'duet'), { recursive: true, mode: 0o700 })
    const db = (this.db = new DatabaseSync(home ? join(home, 'duet', 'history.sqlite') : ':memory:'))
    db.exec(`PRAGMA busy_timeout=300; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS preference(session TEXT PRIMARY KEY, mode TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS detail(id TEXT PRIMARY KEY, session TEXT NOT NULL, started INTEGER, ended INTEGER,
        role TEXT, model TEXT, status TEXT, goal TEXT, evidence TEXT, tokens INTEGER, missing INTEGER DEFAULT 0, takeover INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS recent ON detail(started);
      CREATE TABLE IF NOT EXISTS totals(day TEXT, role TEXT, model TEXT, runs INTEGER, accepted INTEGER,
        rework INTEGER, takeovers INTEGER, tokens INTEGER, missing INTEGER, ms INTEGER, PRIMARY KEY(day,role,model))`)
    this.prune()
  }
  mode(session) {
    return this.db.prepare('SELECT mode FROM preference WHERE session=?').get(session)?.mode ?? 'inherit'
  }
  set(session, mode) {
    if (!['inherit', 'on', 'off'].includes(mode)) throw Error('Invalid Duet mode')
    if (mode === 'inherit') this.db.prepare('DELETE FROM preference WHERE session=?').run(session)
    else this.db.prepare('INSERT OR REPLACE INTO preference VALUES(?,?)').run(session, mode)
  }
  begin(id, session, role, route, goal, now = Date.now()) {
    this.db
      .prepare(`INSERT INTO detail(id,session,started,role,model,status,goal) VALUES(?,?,?,?,?,'RUNNING',?)`)
      .run(id, session, now, role, `${route.provider}/${route.model}`, excerpt(goal, 200))
  }
  usage(id, n) {
    if (n === undefined) return
    this.db
      .prepare('UPDATE detail SET tokens=coalesce(tokens,0)+?,missing=max(missing,?) WHERE id=? AND ended IS NULL')
      .run(n ?? 0, Number(n === null), id)
  }
  report(id, status, evidence) {
    this.db
      .prepare('UPDATE detail SET status=?,evidence=? WHERE id=? AND ended IS NULL')
      .run(status, excerpt(evidence, 1500), id)
  }
  finish(id, status, takeover = false, now = Date.now()) {
    const db = this.db
    db.exec('BEGIN IMMEDIATE')
    try {
      const r = db
        .prepare('UPDATE detail SET ended=?,status=?,takeover=? WHERE id=? AND ended IS NULL RETURNING *')
        .get(now, status, Number(takeover), id)
      if (r)
        db.prepare(
          `INSERT INTO totals VALUES(date(?/1000,'unixepoch','localtime'),?,?,1,?,?,?,?,?,?)
        ON CONFLICT(day,role,model) DO UPDATE SET runs=runs+1,accepted=accepted+excluded.accepted,
        rework=rework+excluded.rework,takeovers=takeovers+excluded.takeovers,tokens=tokens+excluded.tokens,
        missing=missing+excluded.missing,ms=ms+excluded.ms`,
        ).run(
          r.started,
          r.role,
          r.model,
          Number(status === 'ACCEPT'),
          Number(status === 'REWORK'),
          r.takeover,
          r.tokens ?? 0,
          Number(r.missing || r.tokens === null),
          Math.max(0, now - r.started),
        )
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  prune(before = Date.now() - 30 * 86400000) {
    return this.db.prepare('DELETE FROM detail WHERE ended IS NOT NULL AND ended<=?').run(before).changes
  }
  unresolved(session) {
    return this.db
      .prepare(
        'SELECT id,status,goal,evidence FROM detail WHERE session=? AND ended IS NULL ORDER BY started DESC LIMIT 20',
      )
      .all(session)
  }
  summary(period = 'day') {
    const format = { day: '%Y-%m-%d', week: '%G-W%V', month: '%Y-%m' }[period]
    if (typeof format !== 'string') throw Error('Invalid period')
    const totals = this.db
      .prepare(
        `SELECT strftime(?,day) AS period,role,model,sum(runs) runs,sum(accepted) accepted,
      sum(rework) rework,sum(takeovers) takeovers,sum(tokens) tokens,sum(missing) missing,sum(ms) ms
      FROM totals GROUP BY period,role,model ORDER BY period DESC,role,model`,
      )
      .all(format)
    const history = this.db
      .prepare(
        `SELECT id,session,started,ended,role,model,status,goal,tokens,missing,takeover,evidence FROM detail
      ORDER BY ended IS NULL DESC,started DESC LIMIT 200`,
      )
      .all()
    return { totals, history }
  }
  close() {
    this.db.close()
  }
}
