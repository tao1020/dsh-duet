import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath, lstat } from 'node:fs/promises'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'

const run = promisify(execFile)
async function git(cwd, args, signal) {
  const { stdout } = await run(
    'git',
    ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args],
    {
      cwd,
      signal,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' },
    },
  )
  return stdout
}
async function checkout(cwd, signal) {
  let path = cwd
  while (true) {
    try {
      await lstat(join(path, '.git'))
      break
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    const next = resolve(path, '..')
    if (next === path) return { root: cwd }
    path = next
  }
  const common = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal)).trim()
  return { root: path, common: await realpath(common) }
}
export async function workspace(parent, order, signal) {
  const wd = parent.ctx.get('workingDirectory')
  if (wd?.host(parent.session)) throw Error('Duet: remote workspaces need native execution.')
  const base = await realpath(wd ? await wd.ensure(parent, signal) : process.cwd())
  const source = await checkout(base, signal)
  let cwd = base
  if (order.worktree !== undefined) {
    if (!source.common || !isAbsolute(order.worktree)) throw Error('Expected an absolute linked Worktree path.')
    cwd = await realpath(order.worktree)
    const dest = await checkout(cwd, signal)
    if (
      dest.root !== cwd ||
      dest.root === source.root ||
      dest.common !== source.common ||
      !(await lstat(join(cwd, '.git'))).isFile()
    )
      throw Error('Not a separate linked Worktree of this repository.')
    const list = await git(base, ['worktree', 'list', '--porcelain', '-z'], signal)
    if (!list.split('\0').includes(`worktree ${cwd}`)) throw Error('Worktree is not registered.')
  }
  const files = order.scope.filter((f) => f !== 'READ_ONLY')
  const keys = (order.resources ?? []).map((s) => 'resource:' + s.trim().toLowerCase())
  if (order.worktree) keys.push('tree:' + cwd)
  for (const file of files) {
    const path = resolve(cwd, file)
    if (
      relative(cwd, path)
        .split(sep)
        .some((s) => s === '..' || s.toLowerCase() === '.git')
    )
      throw Error('Invalid target')
    keys.push('file:' + path.normalize('NFC').toLowerCase())
  }
  return { cwd, keys, files, repo: source.common ?? source.root, git: !!source.common }
}

// Called after taking locks. Reject symlinks and pre-existing changes, not
// just dirty files tracked in the index. Never stash or roll back user work.
export async function fingerprintsOf(ws) {
  const fingerprints = new Map()
  for (const file of ws.files) {
    let dir = ws.cwd
    for (const part of file.split(sep)) {
      dir = join(dir, part)
      try {
        const stat = await lstat(dir, { bigint: true })
        if (stat.isSymbolicLink()) throw Error(`Symlink in target: ${file}`)
        if (dir === resolve(ws.cwd, file)) {
          if (!stat.isFile() || stat.nlink !== 1n) throw Error(`Unsafe target: ${file}`)
          fingerprints.set(file, `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`)
        }
      } catch (e) {
        if (e.code === 'ENOENT') break
        throw e
      }
    }
  }
  return fingerprints
}
export async function preflight(ws, signal, approved = new Map()) {
  const fingerprints = await fingerprintsOf(ws)
  if (ws.git && ws.files.length) {
    const check = ws.files.filter(
      (f) => !approved.has(f) || !fingerprints.has(f) || fingerprints.get(f) !== approved.get(f),
    )
    if (check.length) {
      const changes = await git(
        ws.cwd,
        ['status', '--porcelain=v1', '--untracked-files=all', '--ignored', '--', ...check],
        signal,
      )
      if (changes)
        throw Error('Existing changes in scoped files. Preserve them; inspect and ask before overlapping edits.')
    }
  }
  return fingerprints
}
