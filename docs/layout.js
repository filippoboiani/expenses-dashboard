// The layout of the expenses sheet. The demo, the .xlsx template and the parser use the same positions.
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const CATEGORIES = ['Rent & Charges', 'Groceries', 'Restaurants & Bars', 'Transport', 'House', 'Healthcare', 'Gifts', 'Shopping', 'Beauty', 'Sport', 'Entertainment', 'Holidays', 'Other']
/** Tabs that the app reads. It ignores every other tab. */
export const TABS = ['Setup', 'Income', 'Budget', 'Dashboard', ...MONTHS]
const SLOTS = 20 // Categories that the template has room for.

const sum = (list) => list.reduce((a, b) => a + b, 0)
const letter = (i) => String.fromCharCode(65 + i)
export const serial = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5 + 25569

/**
 * Builds all tabs. A cell is a value, or { f, v }: a formula and its result.
 * months: 12 lists of [serial, name, category, paid by, paid for, amount].
 * income: 12 lists of [first, second, extra, freelance]. budget: [line, category, this year, next year].
 */
export function layout({ year, people, share, months, income, budget, planned, blankRows = 0 }) {
  const [a, b] = people
  const spent = (rows, category) => sum(rows.filter((r) => r[2] === category).map((r) => r[5]))
  const part = (r, who) => (r[4] === 'Both' ? r[5] * (who === a ? share : 1 - share) : r[4] === who ? r[5] : 0)
  const slots = Array.from({ length: SLOTS }, (_, i) => CATEGORIES[i] ?? '')
  const monthTab = (rows) => Array.from({ length: rows.length + blankRows }, (_, i) => {
    const n = i + 4
    const r = rows[i]
    const formula = (who, cell, split) => ({ f: `IF(H${n}="","",IF(E${n}="Both",H${n}*${split},IF(E${n}=Setup!$B$${cell},H${n},0)))`, v: r ? part(r, who) : '' })
    return [...(r ? r.slice(0, 5) : ['', '', '', '', '']), formula(a, 3, 'Setup!$B$5'), formula(b, 4, '(1-Setup!$B$5)'), r ? r[5] : '']
  })
  return {
    Setup: [
      ['Setup', '', '', 'Categories', '', 'Paid for'],
      ['Year', year, '', slots[0], '', 'Both'],
      ['First person', a, '', slots[1], '', { f: 'B3', v: a }],
      ['Second person', b, '', slots[2], '', { f: 'B4', v: b }],
      ['First person\'s part of shared costs', share, '', slots[3]],
      ...slots.slice(4).map((c) => ['', '', '', c]),
    ],
    Income: [
      ['Month', { f: 'Setup!B3', v: a }, { f: 'Setup!B4', v: b }, { f: 'Setup!B3&" extra"', v: `${a} extra` }, { f: 'Setup!B3&" freelance"', v: `${a} freelance` }],
      ...MONTHS.map((m, i) => [m, ...income[i]]),
    ],
    Budget: [
      ['Line', 'Category', { f: 'Setup!B2', v: year }, { f: 'Setup!B2+1', v: year + 1 }],
      ['Planned income', '', ...planned],
      ['Planned savings', '', ...[2, 3].map((c) => ({ f: `${letter(c)}2-SUM(${letter(c)}4:${letter(c)}200)`, v: (planned[c - 2] || 0) - sum(budget.map((l) => l[c] || 0)) }))],
      ...budget,
    ],
    Dashboard: [
      ['Month', 'Expenses', { f: 'Setup!B3', v: a }, { f: 'Setup!B4', v: b }, ...slots.map((c, i) => ({ f: `IF(Setup!$D$${i + 2}="","",Setup!$D$${i + 2})`, v: c }))],
      ...MONTHS.map((m, i) => [m,
        { f: `SUM(${m}!$H$4:$H$1000)`, v: sum(months[i].map((r) => r[5])) },
        { f: `SUM(${m}!$F$4:$F$1000)`, v: sum(months[i].map((r) => part(r, a))) },
        { f: `SUM(${m}!$G$4:$G$1000)`, v: sum(months[i].map((r) => part(r, b))) },
        ...slots.map((c, k) => { const col = letter(k + 4); return { f: `IF(${col}$1="","",SUMIF(${m}!$C$4:$C$1000,${col}$1,${m}!$H$4:$H$1000))`, v: c && spent(months[i], c) } })]),
      ['Budget left', '', '', '', ...slots.map((c, k) => { const col = letter(k + 4); return { f: `IF(${col}$1="","",SUMIF(Budget!$B$4:$B$200,${col}$1,Budget!$C$4:$C$200)-SUM(${col}2:${col}13))`, v: c && sum(budget.filter((l) => l[1] === c).map((l) => l[2] || 0)) - spent(months.flat(), c) } })],
    ],
    ...Object.fromEntries(MONTHS.map((m, i) => [m, [[m], [], ['Date', 'Expense', 'Category', 'Paid by', 'Paid for', { f: 'Setup!B3', v: a }, { f: 'Setup!B4', v: b }, 'Amount'], ...monthTab(months[i])]])),
  }
}

/** Only the results, as Google Sheets and an .xlsx file give them. */
export const values = (tabs) => Object.fromEntries(Object.entries(tabs).map(([tab, rows]) => [tab, rows.map((r) => r.map((c) => (c !== null && typeof c === 'object' ? c.v : c)))]))
