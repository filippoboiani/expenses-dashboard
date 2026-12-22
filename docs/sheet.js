// Turns the raw cells of the expenses sheet into a typed model. It runs in Node and in the browser.
import { MONTHS } from './layout.js'

const text = (v) => String(v ?? '').trim()

/** Accepts 12.5, "12.5", "€1,000.00" and "-€90.80". Returns null for anything else. */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = text(v).replace(/[€,\s]/g, '')
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : null
}

/** Accepts a sheet serial number or a "M/D/YYYY" string. Returns "YYYY-MM-DD" or null. */
export function toDate(v) {
  if (typeof v === 'number' && v > 0) return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10)
  const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}

/** A short, stable id (cyrb53, 53 bits). It is not for security. */
function hash(s) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 2654435761)
    b = Math.imul(b ^ s.charCodeAt(i), 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

function parseSetup(rows) {
  const cell = (label) => rows.find((r) => text(r[0]).toLowerCase().startsWith(label))?.[1]
  const year = toNumber(cell('year'))
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw new Error('Type the year in the Setup tab')
  const people = [text(cell('first person')), text(cell('second person'))]
  if (!people[0] || !people[1] || people[0] === people[1]) throw new Error('Type two different names in the Setup tab')
  const share = toNumber(rows.find((r) => /part of shared costs/i.test(text(r[0])))?.[1])
  if (share === null || share < 0 || share > 1) throw new Error('The part of shared costs in the Setup tab must be from 0% to 100%')
  return { year, people, share }
}

function parseTransactions(ranges, { people: [a, b], share }) {
  const seen = new Map()
  return MONTHS.flatMap((tab, i) =>
    (ranges[tab] ?? []).flatMap((r, index) => {
      const amount = toNumber(r[7])
      const name = text(r[1])
      if (index < 3 || amount === null || (!name && !amount)) return []
      const date = toDate(r[0])
      const [paidBy, paidFor] = [text(r[3]), text(r[4])]
      // The id survives row moves, but not edits of the date, name, payer or amount.
      const key = [tab, date, name, paidBy, amount.toFixed(2)].join('|')
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      // Rows below the prepared formulas have no shares. Calculate them in the same way.
      const part = { Both: share, [a]: 1, [b]: 0 }[paidFor]
      return [{
        id: hash(`${key}#${n}`),
        month: i + 1,
        row: index + 1,
        date,
        name: name || '(no name)',
        category: text(r[2]) || 'Uncategorised',
        paidBy,
        paidFor,
        personA: toNumber(r[5]) ?? (part === undefined ? 0 : amount * part),
        personB: toNumber(r[6]) ?? (part === undefined ? 0 : amount * (1 - part)),
        amount,
      }]
    }))
}

const parseIncome = (rows) => MONTHS.map((_, i) => {
  const [personA, personB, extra, freelance] = [1, 2, 3, 4].map((c) => toNumber(rows[i + 1]?.[c]) ?? 0)
  return { month: i + 1, personA, personB, extra, freelance }
})

/** One column of the budget tab. A line without a category is a new cost: "Unassigned". */
function parseBudget(rows, col, year) {
  const lines = rows.slice(3).flatMap((r) => {
    const [label, yearly] = [text(r[0]), toNumber(r[col])]
    return label && yearly ? [{ label, yearly, category: text(r[1]) || 'Unassigned' }] : []
  })
  const expenses = lines.reduce((t, l) => t + l.yearly, 0)
  const income = toNumber(rows[1]?.[col])
  return { year, lines, totals: income === null ? { expenses } : { expenses, income, savings: income - expenses } }
}

/** The figures that the sheet itself shows. The app uses them only to reconcile. */
function parseSheetTotals(rows) {
  const heads = (rows[0] ?? []).slice(4).map(text)
  const categories = heads.slice(0, heads.includes('') ? heads.indexOf('') : undefined)
  if (!categories.length) return { months: [], budgetLeft: {}, categories: [] }
  const byCategory = (r) => Object.fromEntries(categories.map((c, i) => [c, toNumber(r?.[i + 4]) ?? 0]))
  return {
    categories,
    months: MONTHS.map((_, i) => {
      const [total, personA, personB] = [1, 2, 3].map((c) => toNumber(rows[i + 1]?.[c]) ?? 0)
      return { month: i + 1, total, personA, personB, categories: byCategory(rows[i + 1]) }
    }),
    budgetLeft: byCategory(rows.find((r) => text(r[0]).toLowerCase() === 'budget left')),
  }
}

/** raw: { title, syncedAt, ranges: { tab: rows } } */
export function parseSheet({ title, syncedAt, ranges }) {
  if (!ranges.Setup) throw new Error('This sheet has no Setup tab. Start from the template')
  const setup = parseSetup(ranges.Setup)
  const transactions = parseTransactions(ranges, setup)
  if (!transactions.length) throw new Error('No expenses found in the month tabs')
  const budget = ranges.Budget ?? []
  const next = parseBudget(budget, 3, setup.year + 1)
  return {
    title: text(title) || String(setup.year),
    syncedAt,
    ...setup,
    transactions,
    income: parseIncome(ranges.Income ?? []),
    budget: parseBudget(budget, 2, setup.year),
    nextBudget: next.lines.length ? next : null,
    sheet: parseSheetTotals(ranges.Dashboard ?? []),
  }
}
