import { setTimeout as sleep } from 'node:timers/promises'

// Acquire a complete set atomically. A waiter never owns a partial set and
// unrelated work may pass it. Expiration never evicts a live owner.
export class ResourceQueue {
  #active = new Set()
  #waiting = []
  snapshot() {
    return [...this.#active, ...this.#waiting].map((r) => ({
      owner: r.owner,
      since: r.since,
      waiting: !this.#active.has(r),
      blockers: [...this.#active].filter((a) => a !== r && conflicts(a, r)).map((a) => a.owner),
    }))
  }
  acquire(owner, keys, signal, timeout = 300_000) {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const r = { owner, keys: new Set(keys), since: Date.now(), resolve }
      const cancel = () => {
        const i = this.#waiting.indexOf(r)
        if (i < 0) return
        this.#waiting.splice(i, 1)
        r.cleanup()
        reject(signal.reason ?? Error('Duet: resource wait timed out. Check active owners.'))
        this.#drain()
      }
      const timer = setTimeout(cancel, timeout)
      r.cleanup = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
      }
      signal.addEventListener('abort', cancel, { once: true })
      this.#waiting.push(r)
      this.#drain()
    })
  }
  // Never wait while holding the repository mutation lock.
  extend(owner, keys) {
    const held = [...this.#active].find((r) => r.owner === owner)
    if (!held || [...this.#active].some((r) => r !== held && keys.some((k) => r.keys.has(k))))
      throw Error('Target reserved by another order.')
    for (const key of keys) held.keys.add(key)
  }
  #drain() {
    const ahead = [...this.#active]
    this.#waiting = this.#waiting.filter((r) => {
      const blocked = ahead.some((a) => conflicts(a, r))
      ahead.push(r)
      if (blocked) return true
      r.cleanup()
      this.#active.add(r)
      r.resolve(() => {
        if (this.#active.delete(r)) this.#drain()
      })
      return false
    })
  }
}
function conflicts(a, b) {
  for (const k of a.keys) if (b.keys.has(k)) return true
  return false
}

export function policy(config, hostLimit, preference) {
  const strategy = ['balanced', 'save'].includes(preference) ? preference : config.strategy?.get()
  const mode = strategy === 'balanced' ? 'balanced' : 'save'
  const host = Number.isSafeInteger(hostLimit) && hostLimit > 0 ? hostLimit : 5
  const requested = config.parallel?.get()
  const parallel = Number.isSafeInteger(requested) && requested > 0 ? requested : 5
  return {
    mode,
    host,
    parallel,
    limit: Math.min(host, parallel),
  }
}
export function newTurn() {
  return {
    active: new Map(),
    reviews: new Map(),
    history: new Map(),
    versions: new Map(),
    integrated: new Set(),
    reminders: 0,
    reworks: new Map(),
    verification: new Map(),
  }
}

// A plan lives for one turn. Bind nodes to order IDs, never to a later reuse of a key.
export function planWave(turn, tasks) {
  if (tasks.length) {
    if (tasks.length > 12) throw Error('Plan too large.')
    const nodes = new Map()
    for (const { key, goal, after = [], history } of tasks) {
      if (
        typeof key !== 'string' ||
        !/^[\w.-]{1,64}$/.test(key) ||
        nodes.has(key) ||
        turn.versions.has(key) ||
        typeof goal !== 'string' ||
        !goal.trim() ||
        !Array.isArray(after) ||
        new Set(after).size !== after.length
      )
        throw Error('Invalid or reused plan key, goal or dependencies.')
      nodes.set(key, { key, goal, after, history })
    }
    const sorted = new Map()
    while (sorted.size < nodes.size) {
      const before = sorted.size
      for (const node of nodes.values())
        if (node.after.every((k) => sorted.has(k))) sorted.set(node.key, node)
      if (before === sorted.size) throw Error('Unknown dependency or cycle.')
    }
    if (turn.plan && planWave(turn, []).ready.length)
      throw Error('Finish the current plan with tasks:[] first.')
    if (turn.plan && (turn.active.size || turn.reviews.size)) throw Error('Review the previous plan first.')
    turn.plan = sorted
    turn.planNotice = false
  }
  if (!turn.plan) throw Error('Supply tasks to start a plan.')
  const ready = [],
    waiting = [],
    blocked = []
  const failed = new Set()
  for (const node of turn.plan.values()) {
    if (node.id) {
      const item = turn.history.get(node.id)
      if (turn.active.has(node.id) || turn.reviews.has(node.id) || item?.decision === 'ACCEPT') continue
      failed.add(node.key)
      blocked.push(node.key)
      continue
    }
    const deps = node.after.map((k) => turn.history.get(turn.plan.get(k).id))
    if (turn.versions.has(node.key) || node.after.some((k) => failed.has(k))) {
      failed.add(node.key)
      blocked.push(node.key)
    } else if (deps.every((d) => d?.decision === 'ACCEPT')) ready.push({ node, deps })
    else waiting.push(node.key)
  }
  return { ready, waiting, blocked }
}

export function reserve(turn, order, id, limit = 5, node) {
  if (turn.active.size >= limit) throw Error(`Duet: limit ${limit}. Wait for an available slot.`)
  if (turn.reviews.size && (!node || [...turn.reviews.values()].some((r) => !r.planned)))
    throw Error('Duet: review outstanding reports before dispatch.')
  const dependencies = order.dependsOn ?? []
  if (dependencies.some((key) => turn.history.get(key)?.decision !== 'ACCEPT')) {
    throw Error('Duet: dependency missing or not accepted. Resolve it before dispatch.')
  }
  const key = order.taskKey ?? id
  if (!/^[\w.-]{1,80}$/.test(key)) throw Error('Duet: invalid task key.')
  const version = order.version ?? 1
  if (!Number.isSafeInteger(version) || version < 1 || version < (turn.versions.get(key) ?? 1))
    throw Error('Duet: stale version.')
  if ([...turn.active.values()].some((r) => r.key === key))
    throw Error('Duet: task still in flight. Cancel or wait before replacing it.')
  if (version > (turn.versions.get(key) ?? 0)) {
    invalidate(turn, key, version)
    turn.reworks.delete(key)
    turn.versions.set(key, version)
  }
  const item = { key, version, id, dependencies, stop: new AbortController(), started: Date.now() }
  if (node) {
    item.planned = true
    node.id = id
  }
  turn.active.set(id, item)
  return item
}

export function invalidate(turn, key, version) {
  const stale = new Set()
  const rows = [...turn.active.values(), ...turn.history.values()]
  for (const r of rows) if (r.key === key && r.version < version) stale.add(r.id)
  for (let size = -1; size !== stale.size; ) {
    size = stale.size
    for (const r of rows) if (r.dependencies.some((id) => stale.has(id))) stale.add(r.id)
  }
  for (const r of rows)
    if (stale.has(r.id)) {
      r.decision = 'SUPERSEDED'
      r.stop?.abort(Error('Duet: superseded order. Inspect partial changes.'))
      turn.reviews.delete(r.id)
    }
  turn.versions.set(key, version)
  return stale
}

export function sameModel(a, b) {
  return !!a?.model && a.model === b?.model && a.provider === b.provider
}

export function modelFault(message = '') {
  if (
    /sandbox|permission denied|approval|cancelled|canceled|aborted|context length|content filter/i.test(
      message,
    )
  )
    return
  if (
    /quota|insufficient[_ ](?:balance|funds|credits)|billing|credit balance|usage limit|额度|欠费|余额不足|\b402\b/i.test(
      message,
    )
  )
    return 'quota'
  if (/\b(?:408|504|ETIMEDOUT)\b|timeout|timed out|超时/i.test(message)) return 'timeout'
  if (
    /\b(?:401|429|5\d\d|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)\b|rate[ _-]?limit|unavailable|network|fetch failed|connection (?:error|failed|refused|reset|closed)|(?:model|provider).*?(?:not found|does not exist|offline|not registered)|unknown (?:provider|model)|限流|不可用|网络错误/i.test(
      message,
    )
  )
    return 'unavailable'
}
export function transient(message) {
  if (
    /quota|insufficient|billing|balance|exhausted|permission|denied|unauthorized|model not found|额度|欠费/i.test(
      message,
    )
  )
    return false
  return /\b(?:429|502|503|504|ECONNRESET|EAI_AGAIN|ETIMEDOUT)\b|rate[ -]?limit|temporarily unavailable|network error/i.test(
    message,
  )
}

// Only transport failures before effects can be retried. One shared cooldown
// per provider; other providers and already running orders remain independent.
export class Circuit {
  constructor(delay = sleep, clock = Date.now) {
    this.until = new Map()
    this.delay = delay
    this.clock = clock
  }
  async run(provider, job, signal, start) {
    for (let n = 0; ; n++) {
      signal.throwIfAborted()
      let ms
      while ((ms = (this.until.get(provider) ?? 0) - this.clock()) > 0)
        await this.delay(ms, undefined, { signal })
      signal.throwIfAborted()
      let result
      try {
        result = await start(n)
      } catch (error) {
        result = { stopReason: 'error', diagnostic: String(error).slice(0, 500) }
      }
      signal.throwIfAborted()
      if (job.hasBackup || result?.stopReason !== 'error' || !transient(result.diagnostic ?? ''))
        return result
      this.until.set(provider, Math.max(this.until.get(provider) ?? 0, this.clock() + 1000 * 2 ** n))
      if (n >= 2 || job.effects || job.failure) return result
      job.retries = n + 1
    }
  }
}

export function heartbeat(job, now = Date.now()) {
  job.progress = now
  job.checking = false
}
export function watch(job, now = Date.now()) {
  const idle = now - job.progress
  const age = now - job.started
  if (age >= 1_800_000) return 'Task deadline reached.'
  if (idle >= 180_000) job.checking = true
  if (idle >= (job.idleMs ?? 300_000) && !job.longRunning) return 'No progress before idle timeout.'
}
