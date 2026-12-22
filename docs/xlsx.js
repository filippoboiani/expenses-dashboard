// Reads the cell values of an .xlsx file. An .xlsx file is a zip of XML files.
const decode = (bytes) => new TextDecoder().decode(bytes)
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (name ? ENTITIES[name] ?? all : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))))
const attribute = (tag, name) => { const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`)); return m && unescape(m[1]) }
const textOf = (xml) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('')

/** Returns read(path) → text or null. */
function unzip(buffer) {
  const view = new DataView(buffer)
  // The end record is in the last 64 KB.
  let end = buffer.byteLength - 22
  while (end >= 0 && end > buffer.byteLength - 66_000 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('This is not an .xlsx file')
  const files = new Map()
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const [size, name, extra, comment] = [view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)]
    files.set(decode(new Uint8Array(buffer, at + 46, name)), { method: view.getUint16(at + 10, true), size, offset: view.getUint32(at + 42, true) })
    at += 46 + name + extra + comment
  }
  return async (path) => {
    const file = files.get(path)
    if (!file) return null
    const start = file.offset + 30 + view.getUint16(file.offset + 26, true) + view.getUint16(file.offset + 28, true)
    const bytes = new Uint8Array(buffer, start, file.size)
    if (!file.method) return decode(bytes)
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
  }
}

function cells(xml, strings) {
  const rows = []
  for (const [, head, body = ''] of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, letters, row] = attribute(head, 'r').match(/^([A-Z]+)(\d+)$/)
    const type = attribute(head, 't')
    const v = body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1]
    const value = type === 'inlineStr' ? textOf(body) : v === undefined ? '' : type === 's' ? strings[v] : type && type !== 'n' ? unescape(v) : Number(v)
    const col = [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
    if (value !== '') (rows[row - 1] ??= [])[col] = value
  }
  return Array.from(rows, (r) => Array.from(r ?? [], (c) => c ?? ''))
}

/** Returns { tab: rows } for the tabs in `wanted`. */
export async function readXlsx(buffer, wanted) {
  const read = unzip(buffer)
  const [book, links, shared] = await Promise.all(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml'].map(read))
  if (!book || !links) throw new Error('This is not an .xlsx file')
  const targets = new Map([...links.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => [attribute(tag, 'Id'), attribute(tag, 'Target')]))
  const strings = [...(shared ?? '').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => textOf(m[1] ?? ''))
  const tabs = [...book.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => [attribute(tag, 'name'), targets.get(attribute(tag, 'r:id'))]).filter(([name]) => wanted.includes(name))
  return Object.fromEntries(await Promise.all(tabs.map(async ([name, target]) => [name, cells(await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`) ?? '', strings)])))
}
