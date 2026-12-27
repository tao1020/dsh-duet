import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const MAX = Number.MAX_SAFE_INTEGER
// Guard reads too: an older database may already contain an int64 that node:sqlite cannot return.
const detailUsage = `CASE WHEN tokens BETWEEN 0 AND ${MAX} THEN tokens END AS tokens,
  CASE WHEN tokens IS NOT NULL AND tokens NOT BETWEEN 0 AND ${MAX} THEN 1 ELSE missing END AS missing`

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
  const stream = event.data?.stream
  const u = event.data?.usage ??
    (Array.isArray(stream) && stream.findLast((b) => b?.chunk?.type === 'usage')?.chunk.usage)
  if (!u) return null
  const counts = [u.inputTokens, u.outputTokens, u.cacheReadTokens ?? 0, u.cacheWriteTokens ?? 0]
  if (!counts.every((x) => Number.isSafeInteger(x) && x >= 0)) return null
  const sum = counts.reduce((a, b) => a + b, 0)
  return Number.isSafeInteger(sum) ? sum : null
}

export function periodFormat(period = 'day') {
  if (!['day', 'week', 'month'].includes(period)) throw Error('Invalid period')
  return { day: '%Y-%m-%d', week: '%G-W%V', month: '%Y-%m' }[period]
}

// Local calendar boundaries, including ISO weeks crossing a year boundary.
function calendar(period, now) {
  const cursor = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  const today = cursor.toISOString().slice(0, 10)
  if (period === 'month') cursor.setUTCDate(1)
  if (period === 'week') cursor.setUTCDate(cursor.getUTCDate() + 4 - (cursor.getUTCDay() || 7))
  const buckets = new Map()
  for (let i = 0; i < { day: 7, week: 8, month: 6 }[period]; i++) {
    const year = cursor.getUTCFullYear()
    const number = 1 + Math.floor((cursor - Date.UTC(year, 0, 1)) / 604800000)
    const key =
      period === 'week'
        ? `${year}-W${String(number).padStart(2, '0')}`
        : cursor.toISOString().slice(0, period === 'day' ? 10 : 7)
    const start = new Date(cursor)
    if (period === 'week') start.setUTCDate(start.getUTCDate() - 3) // ISO Thursday → Monday
    buckets.set(key, {
      period: key,
      start: start.toISOString().slice(0, 10),
      Pilot: 0,
      Operator: 0,
      Reviewer: 0,
      Native: 0,
      runs: 0,
      missing: 0,
      accepted: 0,
      rework: 0,
      takeovers: 0,
    })
    if (period === 'month') cursor.setUTCMonth(cursor.getUTCMonth() - 1)
    else cursor.setUTCDate(cursor.getUTCDate() - (period === 'week' ? 7 : 1))
  }
  return { buckets, today }
}

function aggregate(rows, buckets) {
  for (const r of rows) {
    const b = buckets.get(r.period)
    if (!b) continue
    const sum = b[r.role] + r.tokens
    if (Number.isSafeInteger(sum)) b[r.role] = sum
    else {
      // This model's tokens were omitted, not its runs. Count each affected run only once.
      b.missing += r.runs - r.missing
      b.partialRoles ??= []
      if (!b.partialRoles.includes(r.role)) b.partialRoles.push(r.role)
    }
    for (const k of ['runs', 'missing', 'accepted', 'rework', 'takeovers']) b[k] += r[k]
  }
  return [...buckets.values()].reverse()
}

export function timeline(rows, period, now = new Date()) {
  periodFormat(period)
  return aggregate(rows, calendar(period, now).buckets)
}

export class Ledger {
  nativeTurns = new WeakMap()

  // Observe only. Native agents may outlive their Pilot and never need order review.
  nativeEvent(session, event, activeParent, managed) {
    const { id, parentSession, origin } = session.header
    if (origin !== 'subagent' || !id || !parentSession) return
    if (event.type === 'turn/start') {
      this.nativeTurns.delete(session)
      if (activeParent && !managed) this.nativeTurns.set(session, {
        id: `native:${id}:${event.seq}`, started: event.time, turn: event.data.turn,
        tokens: 0, missing: false,
      })
      return
    }
    const row = this.nativeTurns.get(session)
    if (!row) return
    const n = usageOf(event)
    if (n !== undefined) {
      if (n === null || n > MAX - row.tokens) row.missing = true
      else row.tokens += n
      const source = event.data?.message?.source
      if (source?.provider && source.model) row.route ??= source
    }
    if (event.type !== 'turn/end') return
    this.nativeTurns.delete(session)
    this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM detail WHERE id=?').get(row.id)) return
      const route = row.route ?? { provider: '?', model: '?' }
      this.begin(row.id, parentSession, 'Native', route, `Turn ${row.turn}`, row.started)
      this.usage(row.id, row.tokens)
      if (row.missing || !row.route) this.usage(row.id, null)
      this.settle(row.id, event.data?.reason?.kind === 'completed' ? 'DONE' : 'INTERRUPTED', false, event.time)
    })
  }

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
    if (!['inherit', 'on', 'off', 'balanced', 'save'].includes(mode)) throw Error('Invalid Duet mode')
    if (mode === 'inherit') this.db.prepare('DELETE FROM preference WHERE session=?').run(session)
    else this.db.prepare('INSERT OR REPLACE INTO preference VALUES(?,?)').run(session, mode)
  }
  begin(id, session, role, route, goal, now = Date.now()) {
    this.db
      .prepare(`INSERT INTO detail(id,session,started,role,model,status,goal) VALUES(?,?,?,?,?,'RUNNING',?)`)
      .run(id, session, now, role, `${route.provider}/${route.model}`, excerpt(goal, 200))
  }
  // Keep the public order id on the current attempt so review still settles it.
  switchRoute(id, route, reason) {
    this.transaction(() => {
      const attempt = randomUUID()
      const previous = this.db
        .prepare('UPDATE detail SET id=? WHERE id=? AND ended IS NULL RETURNING session,goal')
        .get(attempt, id)
      if (!previous) throw Error('Inactive Duet order.')
      this.report(attempt, 'FAILOVER', reason)
      this.settle(attempt, 'FAILOVER', false, Date.now())
      this.begin(id, previous.session, 'Operator', route, previous.goal)
    })
  }
  usage(id, n) {
    if (n === undefined) return
    const valid = Number.isSafeInteger(n) && n >= 0
    const value = valid ? n : 0
    this.db
      .prepare(
        `UPDATE detail SET tokens=CASE WHEN coalesce(tokens,0)<=? THEN coalesce(tokens,0)+? ELSE tokens END,
          missing=max(missing,?,coalesce(tokens,0)>?) WHERE id=? AND ended IS NULL`,
      )
      .run(MAX - value, value, Number(!valid), MAX - value, id)
  }
  report(id, status, evidence) {
    this.db
      .prepare('UPDATE detail SET status=?,evidence=? WHERE id=? AND ended IS NULL')
      .run(status, excerpt(evidence, 1500), id)
  }
  finish(id, status, takeover = false, now = Date.now()) {
    this.transaction(() => this.settle(id, status, takeover, now))
  }
  transaction(fn) {
    const db = this.db
    db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  settle(id, status, takeover, now) {
    const db = this.db
    const r = db
      .prepare(`UPDATE detail SET ended=?,status=?,takeover=? WHERE id=? AND ended IS NULL
        RETURNING started,role,model,takeover,${detailUsage}`)
      .get(now, status, Number(takeover), id)
    if (r)
      db.prepare(
        `INSERT INTO totals VALUES(date(?/1000,'unixepoch','localtime'),?,?,1,?,?,?,?,?,?)
        ON CONFLICT(day,role,model) DO UPDATE SET runs=runs+1,accepted=accepted+excluded.accepted,
        rework=rework+excluded.rework,takeovers=takeovers+excluded.takeovers,
        tokens=CASE WHEN tokens<=${MAX}-excluded.tokens THEN tokens+excluded.tokens ELSE tokens END,
        missing=missing+max(excluded.missing,tokens>${MAX}-excluded.tokens),ms=ms+excluded.ms`,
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
  isUnresolved(session, id) {
    return !!this.db.prepare('SELECT 1 FROM detail WHERE id=? AND session=? AND ended IS NULL').get(id, session)
  }
  summary(period = 'day', recent = false, now = new Date()) {
    const format = periodFormat(period)
    const { buckets, today } = calendar(period, now)
    const range = recent ? [[...buckets.values()].at(-1).start, today] : []
    // total() avoids integer SUM overflow. Non-negative integer totals are exact through MAX.
    const totals = this.db
      .prepare(
        `SELECT strftime(?,day) AS period,role,model,sum(runs) runs,sum(accepted) accepted,
      sum(rework) rework,sum(takeovers) takeovers,total(tokens) tokens,sum(missing) missing,sum(ms) ms
      FROM totals ${recent ? 'WHERE day BETWEEN ? AND ?' : ''}
      GROUP BY period,role,model ORDER BY period DESC,role,model`,
      )
      .all(format, ...range)
    for (const row of totals) {
      if (!Number.isSafeInteger(row.tokens) || row.tokens < 0) {
        row.tokens = 0
        row.missing = row.runs
      }
    }
    const history = this.db
      .prepare(
        `SELECT id,session,started,ended,role,model,status,goal,${detailUsage},takeover,evidence FROM detail
      ORDER BY ended IS NULL DESC,started DESC,id LIMIT 200`,
      )
      .all()
    return { totals, history, timeline: aggregate(totals, buckets), period, recent }
  }
  close() {
    this.db.close()
  }
}
