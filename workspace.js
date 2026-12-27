import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath, lstat } from 'node:fs/promises'
import { join, resolve, relative, isAbsolute, sep, dirname } from 'node:path'
import { targetName } from './protocol.js'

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
function checkDirectory(parent, expected) {
  const wd = parent.ctx.get('workingDirectory')
  if (!wd) throw Error('Duet: working directory unavailable.')
  if (wd.host(parent.session)) throw Error('Duet: remote workspaces need native execution.')
  const current = wd.get(parent.session)
  if (!isAbsolute(current) || (expected !== undefined && current !== expected))
    throw Error('Duet: working directory changed or invalid. Inspect before redispatch.')
  return current
}

async function checkRoot(cwd) {
  if (await realpath(cwd) !== cwd) throw Error('Duet: workspace root redirected. Inspect before redispatch.')
}

export async function checkActivation(parent, ws) {
  await checkRoot(ws.cwd)
  checkDirectory(parent, ws.directory)
}

export async function workspace(parent, order, signal, previous) {
  const directory = checkDirectory(parent, previous?.directory)
  const ensured = await parent.ctx.get('workingDirectory').ensure(parent, signal)
  if (ensured !== directory) throw Error('Duet: working directory recovered. Inspect before redispatch.')
  const base = await realpath(directory)
  if (previous && previous.base !== base) throw Error('Duet: workspace root changed. Inspect before redispatch.')
  const source = await checkout(base, signal)
  let cwd = base
  if (order.worktree !== undefined) {
    if (!source.common || !isAbsolute(order.worktree)) throw Error('Expected an absolute linked Worktree path.')
    const list = await git(base, ['worktree', 'list', '--porcelain', '-z'], signal)
    if (!list.split('\0').includes(`worktree ${order.worktree}`)) throw Error('Worktree is not registered.')
    cwd = order.worktree
    await checkRoot(cwd)
    const dest = await checkout(cwd, signal)
    if (
      dest.root !== cwd ||
      dest.root === source.root ||
      dest.common !== source.common ||
      !(await lstat(join(cwd, '.git'))).isFile()
    )
      throw Error('Not a separate linked Worktree of this repository.')
  }
  if (previous && previous.cwd !== cwd) throw Error('Duet: working directory changed. Inspect before redispatch.')
  const files = [...new Set((order.scope ?? []).filter((f) => f !== 'READ_ONLY' && f !== 'PLUGINS')
    .map((f) => targetName(cwd, f)))]
  const keys = (order.resources ?? []).map((s) => 'resource:' + s.trim().toLowerCase())
  if (order.worktree) keys.push('tree:' + cwd)
  for (const file of files) {
    const path = resolve(cwd, file)
    keys.push('file:' + path.normalize('NFC').toLowerCase())
  }
  return { directory, base, cwd, keys, files, repo: source.common ?? source.root, git: !!source.common }
}

// Called after taking locks. Reject symlinks and pre-existing changes, not
// just dirty files tracked in the index. Never stash or roll back user work.
export async function fingerprintsOf(ws) {
  await checkRoot(ws.cwd)
  const fingerprints = new Map()
  for (const file of ws.files) {
    // External paths are lock keys only. Never probe them with plugin privileges.
    if (isAbsolute(file)) continue
    let dir = ws.cwd
    for (const part of relative(dir, resolve(ws.cwd, file)).split(sep)) {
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
// Find the checkout containing the target even when its parent is not created yet.
export async function targetRepo(path, signal) {
  let dir = path
  while (true) {
    try {
      await lstat(dir)
      break
    } catch (e) {
      if (e.code !== 'ENOENT' || dirname(dir) === dir) throw e
      dir = dirname(dir)
    }
  }
  return checkout(dir, signal)
}

export async function preflight(ws, signal, approved = new Map()) {
  const fingerprints = await fingerprintsOf(ws)
  const groups = new Map()
  for (const file of ws.files) {
    if (isAbsolute(file)) continue
    if (fingerprints.has(file) && approved.get(file) === fingerprints.get(file)) continue
    const path = resolve(ws.cwd, file)
    const repo = await targetRepo(dirname(path), signal)
    if (!repo.common) continue
    if (!groups.has(repo.root)) groups.set(repo.root, [])
    groups.get(repo.root).push(relative(repo.root, path))
  }
  for (const [root, files] of groups) {
    const changes = await git(root,
      ['status', '--porcelain=v1', '--untracked-files=all', '--ignored', '--', ...files], signal)
    if (changes)
      throw Error('Existing changes in scoped files. Preserve them; inspect and ask before overlapping edits.')
  }
  return fingerprints
}
