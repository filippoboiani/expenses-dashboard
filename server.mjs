// Local-only server: static files, sheet sync, and storage for notes and plans.
import { createServer } from 'node:http'
import { access, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { fetchSheet } from './google.mjs'
import { annotate, cleanPlanning, modelsOf, pickYears } from './docs/store.js'

const PORT = Number(process.env.PORT || 4310)
const KEY_FILE = process.env.GOOGLE_KEY_FILE || join(homedir(), '.config/expenses-dashboard/service-account.json')
const DATA = process.env.DATA_DIR || join(import.meta.dirname, 'data')
const PUBLIC = join(import.meta.dirname, 'docs')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
// Only the files that exist at the start. A request path never reaches the file system.
const FILES = new Map((await readdir(PUBLIC)).filter((f) => TYPES[extname(f)]).map((f) => [`/${f}`, f]))
FILES.set('/', 'index.html')

const exists = (path) => access(path).then(() => true, () => false)
const load = async (name, fallback) => { const path = join(DATA, `${name}.json`); return (await exists(path)) ? JSON.parse(await readFile(path, 'utf8')) : fallback }

async function save(name, value) {
  const path = join(DATA, `${name}.json`)
  await mkdir(DATA, { recursive: true, mode: 0o700 })
  // Write to a temporary file first, so a crash cannot damage saved notes.
  await writeFile(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 })
  await rename(`${path}.tmp`, path)
}

const payload = async () => ({
  ...modelsOf({ raw: await load('raw', null), previous: await load('previous', null) }),
  annotations: await load('annotations', {}),
  planning: await load('planning', {}),
  demo: false,
  hosted: false,
  canSync: Boolean(process.env.SHEET_ID) && (await exists(KEY_FILE)),
})

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('The request is too large'), { status: 413 })
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

/** Checks the sheets before it replaces a good snapshot. */
async function keep(sheets) {
  const { raw, previous } = pickYears(sheets)
  await save('raw', raw)
  if (previous) await save('previous', previous)
  return payload()
}

const ACTIONS = {
  '/api/annotations': async (body) => { const all = annotate(await load('annotations', {}), body); await save('annotations', all); return all },
  '/api/planning': async (body) => { await save('planning', cleanPlanning(body)); return { ok: true } },
  '/api/import': (body) => keep(body.sheets),
  '/api/sync': async () => keep(await Promise.all([process.env.SHEET_ID, process.env.SHEET_ID_PREVIOUS].filter(Boolean).map((sheetId) => fetchSheet({ sheetId, keyFile: KEY_FILE })))),
}

// One write at a time, so two fast saves cannot overwrite each other.
let queue = Promise.resolve()
const inOrder = (fn) => (queue = queue.then(fn, fn))

createServer(async (req, res) => {
  const send = (status, type, body) => res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  }).end(body)
  const json = (status, value) => send(status, 'application/json; charset=utf-8', JSON.stringify(value))
  try {
    // Refuse other host names, so a website cannot reach this server through DNS rebinding.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'Forbidden')
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    const file = req.method === 'GET' && FILES.get(pathname)
    if (file) {
      const body = await readFile(join(PUBLIC, file))
      // The page works without a server. This mark tells it to use this one.
      return send(200, TYPES[extname(file)], file === 'index.html' && !searchParams.has('demo') ? String(body).replace('<html', '<html data-server') : body)
    }
    if (req.method === 'GET' && pathname === '/api/data') return json(200, await payload())
    const action = req.method === 'POST' && Object.hasOwn(ACTIONS, pathname) && ACTIONS[pathname]
    if (!action) return send(404, 'text/plain', 'Not found')
    // A cross-site page cannot send this content type without a CORS preflight, which this server never approves.
    if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Send JSON' })
    const body = await readBody(req, pathname === '/api/import' ? 10_000_000 : 500_000)
    return json(200, await inOrder(() => action(body)))
  } catch (error) {
    if (!error.status) console.error(error)
    return json(error.status ?? 500, { error: error.message })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Expenses dashboard: http://localhost:${PORT}\nDemo with invented data: http://localhost:${PORT}/?demo`))
