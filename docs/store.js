// Rules for saved data. The local server and the browser-only version use the same rules.
import { parseSheet } from './sheet.js'

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }) }

/** One annotation: { id, note, labels, dismissed }. An empty annotation deletes the entry. */
export function annotate(all, { id, note = '', labels = [], dismissed = false }) {
  const valid = typeof id === 'string' && /^[\w:.-]{1,80}$/.test(id) && id !== '__proto__' &&
    typeof note === 'string' && typeof dismissed === 'boolean' &&
    Array.isArray(labels) && labels.every((l) => typeof l === 'string' && l.length <= 40)
  if (!valid) fail('The note is not valid')
  const next = { ...all }
  if (note.trim() || labels.length || dismissed) next[id] = { note: note.trim(), labels, dismissed }
  else delete next[id]
  return next
}

/** The planning data is one document: plans, balances, events, contract dates and tax decisions. */
export function cleanPlanning(value) {
  const valid = isObject(value) && ['plans', 'events'].every((k) => Array.isArray(value[k]) && value[k].length <= 100 && value[k].every(isObject)) &&
    value.plans.every((p) => Array.isArray(p.items) && p.items.every((i) => Number.isFinite(i?.amount))) &&
    ['balances', 'contracts', 'tax'].every((k) => isObject(value[k]))
  if (!valid) fail('The planning data is not valid')
  const { plans, active = null, balances, events, contracts, tax } = value
  return { plans, active, balances, events, contracts, tax }
}

/** One or two sheets, in any order. The newer year is the main one. The other must be the year before. */
export function pickYears(sheets) {
  if (!Array.isArray(sheets) || !sheets.length || sheets.length > 2 || !sheets.every((s) => isObject(s) && isObject(s.ranges))) fail('Select one or two sheets')
  const list = sheets.map((raw) => {
    try { return { raw, year: parseSheet(raw).year } } catch (error) { return fail(`${raw.title}: ${error.message}`) }
  }).sort((a, b) => b.year - a.year)
  if (list[1] && list[1].year !== list[0].year - 1) fail('The two sheets must be for two years in a row')
  return { raw: list[0].raw, previous: list[1]?.raw ?? null }
}

export function modelsOf({ raw, previous }) {
  const model = raw ? parseSheet(raw) : null
  const before = previous ? parseSheet(previous) : null
  // An old file can remain after a change of year. Compare only with the year before.
  return { model, previous: before && before.year === model?.year - 1 ? before : null }
}
