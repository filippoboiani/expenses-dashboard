// Pure functions: model in, figures out. No DOM, so node --test can run them.
import { MONTHS } from './layout.js'

export { MONTHS }
export const PEOPLE = { all: 'Household', personA: 'Alex', personB: 'Sam' }
export const FIXED = 'Rent & Charges'
/** How the two people split shared costs and the household budget. */
export const SHARE = { all: 1, personA: 0.5, personB: 0.5 }
/** Takes the names and the split from the Setup tab. Call it before you use a new model. */
export function setup({ people: [personA, personB], share }) {
  Object.assign(PEOPLE, { personA, personB })
  Object.assign(SHARE, { personA: share, personB: Math.round((1 - share) * 1e6) / 1e6 })
}
/** Income columns by their name. */
const incomeColumns = () => ({ [PEOPLE.personA]: 'personA', [PEOPLE.personB]: 'personB', [`${PEOPLE.personA} extra`]: 'extra', [`${PEOPLE.personA} freelance`]: 'freelance' })

const eur0 = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const eur2 = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
// A true minus sign and a word joiner keep the sign on the same line as the amount.
const minus = (s) => s.replace('-', '\u2212\u2060')
export const euro = (n) => minus(eur0.format(Math.round(n) || 0))
export const cents = (n) => minus(eur2.format(Math.round(n * 100) / 100 || 0))
export const percent = (n) => (Number.isFinite(n) ? minus(`${(n * 100).toFixed(1)}%`) : '–')
export const signed = (n) => `${Math.round(n) > 0 ? '+\u2060' : ''}${euro(n)}`

export const sum = (list, f = (x) => x) => list.reduce((total, x) => total + f(x), 0)
export function median(list) {
  if (!list.length) return 0
  const s = [...list].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
const groupBy = (list, f) => Map.groupBy(list, f)
const inRange = (from, to) => (x) => x.month >= from && x.month <= to
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Expense amount from one person's point of view: their share, not what they paid. */
export const valueOf = (t, person) => (person === 'all' ? t.amount : t[person])
export const incomeOf = (r, person) =>
  (person === 'personA' ? 0 : r.personB) + (person === 'personB' ? 0 : r.personA + r.extra + r.freelance)

/**
 * A month is complete when it has ended and its tab holds more than the recurring rows of day 1.
 * This keeps a half-filled month out of averages and budget pace.
 */
export function completeMonths(model, today = new Date()) {
  return MONTHS.map((_, i) => i + 1).filter((m) =>
    new Date(model.year, m, 1) <= today &&
    model.transactions.some((t) => t.month === m && t.date && !t.date.endsWith('-01')))
}

export function monthly(model, { from, to, person }) {
  return range(from, to).map((month) => {
    const income = incomeOf(model.income[month - 1], person)
    const expense = sum(model.transactions.filter((t) => t.month === month), (t) => valueOf(t, person))
    return { month, income, expense, net: income - expense }
  })
}

export function summary(model, view) {
  const months = monthly(model, view)
  const income = sum(months, (m) => m.income)
  const expense = sum(months, (m) => m.expense)
  const budget = (sum(model.budget.lines, (l) => l.yearly) / 12) * months.length * SHARE[view.person]
  return {
    months, income, expense, budget,
    net: income - expense,
    rate: income ? (income - expense) / income : 0,
    average: expense / months.length,
    median: median(months.map((m) => m.expense)),
    fixed: sum(model.transactions.filter(inRange(view.from, view.to)).filter((t) => t.category === FIXED), (t) => valueOf(t, view.person)),
  }
}

export function categories(model, { from, to, person }) {
  const count = to - from + 1
  const spent = groupBy(model.transactions.filter(inRange(from, to)), (t) => t.category)
  const budgets = groupBy(model.budget.lines, (l) => l.category)
  const next = groupBy(model.nextBudget?.lines ?? [], (l) => l.category)
  const names = new Set([...model.transactions.map((t) => t.category), ...budgets.keys(), ...next.keys()])
  return [...names].map((name) => {
    const tx = spent.get(name) ?? []
    const byMonth = range(from, to).map((m) => sum(tx.filter((t) => t.month === m), (t) => valueOf(t, person)))
    const total = sum(byMonth)
    const yearly = sum(budgets.get(name) ?? [], (l) => l.yearly) * SHARE[person]
    const budget = (yearly / 12) * count
    return {
      name, total, byMonth, yearly, budget,
      left: budget - total,
      average: total / count,
      median: median(byMonth),
      count: tx.filter((t) => valueOf(t, person)).length,
      next: sum(next.get(name) ?? [], (l) => l.yearly) * SHARE[person],
    }
  }).sort((a, b) => b.total - a.total)
}

export const words = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\d+/g, ' ').split(/[^a-z]+/).filter((w) => w.length > 1)

/** Fixed payments: once a month per payer, in 3 or more months, with a steady amount. */
export function recurring(model) {
  return [...groupBy(model.transactions, (t) => `${words(t.name).join(' ')}|${t.paidBy}`)].flatMap(([key, list]) => {
    const months = new Set(list.map((t) => t.month))
    const amounts = list.map((t) => t.amount)
    if (months.size < 3 || months.size !== list.length || Math.min(...amounts) <= 0) return []
    if (Math.max(...amounts) / Math.min(...amounts) > 1.25) return []
    // Present in most months between the first and the last one. This removes fuel and other chance repeats.
    if (months.size / (Math.max(...months) - Math.min(...months) + 1) < 0.6) return []
    const last = list.at(-1)
    return [{
      key, name: last.name, paidBy: last.paidBy, category: last.category, amount: last.amount,
      first: amounts[0], count: months.size, months: [...months], lastMonth: Math.max(...months), total: sum(amounts), yearly: last.amount * 12,
      ids: list.map((t) => t.id),
    }]
  }).sort((a, b) => b.yearly - a.yearly)
}

/** Months of a year in which a payment is still active. `end` is its last month, as "YYYY-MM". */
export const activeMonths = (year, end) => (end ? Math.min(12, Math.max(0, (Number(end.slice(0, 4)) - year) * 12 + Number(end.slice(5, 7)))) : 12)

/** Position of the first person: positive = the second person owes the first, negative = the opposite. */
export function settlement(model, to = 12) {
  let balance = 0
  return range(1, to).map((month) => {
    const tx = model.transactions.filter((t) => t.month === month)
    const paid = (who) => sum(tx.filter((t) => t.paidBy === who), (t) => t.amount)
    const r = {
      month,
      personAPaid: paid(PEOPLE.personA), personAShare: sum(tx, (t) => t.personA),
      personBPaid: paid(PEOPLE.personB), personBShare: sum(tx, (t) => t.personB),
    }
    r.change = r.personAPaid - r.personAShare
    r.balance = balance += r.change
    return r
  })
}

export const settlementText = (balance) => Math.abs(balance) < 0.5 ? 'You are even'
  : balance > 0 ? `${PEOPLE.personB} owes ${PEOPLE.personA} ${cents(balance)}` : `${PEOPLE.personA} owes ${PEOPLE.personB} ${cents(-balance)}`

/** Year-end estimate: complete months as they are, each other month at the median (or higher if already spent). */
export function forecast(model, complete, person) {
  const all = monthly(model, { from: 1, to: 12, person })
  const done = all.filter((m) => complete.includes(m.month))
  const typical = median(done.map((m) => m.expense))
  const expense = sum(all, (m) => (complete.includes(m.month) ? m.expense : Math.max(m.expense, typical)))
  const income = sum(all, (m) => m.income)
  return { expense, income, net: income - expense, typical, open: 12 - done.length }
}

/** Findings for the selected period, most important first. */
export function insights(model, view, complete) {
  const { person, from, to } = view
  const s = summary(model, view)
  const cats = categories(model, view)
  const tx = model.transactions.filter(inRange(from, to)).filter((t) => valueOf(t, person) > 0)
  const out = []
  const add = (id, severity, title, text, link) => out.push({ id, severity, title, text, link })
  const { income: planIncome = 0, savings: planSavings = 0 } = model.budget.totals
  const targetRate = planIncome ? planSavings / planIncome : 0

  const over = s.expense - s.budget
  if (s.budget) {
    add('budget', over > s.budget * 0.05 ? 'bad' : over > 0 ? 'warn' : 'good',
      over > 0 ? `Spending is ${euro(over)} over budget` : `Spending is ${euro(-over)} under budget`,
      `Actual ${euro(s.expense)} against ${euro(s.budget)} for ${s.months.length} month(s), a difference of ${percent(Math.abs(over) / s.budget)}.`, 'budget')
  }
  if (s.income) {
    const gap = s.income * targetRate - s.net
    add('savings', s.rate < 0 ? 'bad' : gap > 0 ? 'warn' : 'good', `Savings rate is ${percent(s.rate)}; the plan is ${percent(targetRate)}`,
      gap > 0 ? `You saved ${euro(s.net)}. The planned rate needs ${euro(gap)} more in this period.` : `You saved ${euro(s.net)}, which is ${euro(-gap)} above the planned rate.`)
  }

  const overruns = cats.filter((c) => c.budget && c.left < 0).sort((a, b) => a.left - b.left)
  if (overruns.length) {
    const top = overruns.slice(0, 3)
    add('overruns', 'bad', `${top[0].name} is the largest overrun: ${euro(-top[0].left)}`,
      `${top.map((c) => `${c.name} ${euro(-c.left)} (${percent(-c.left / c.budget)} over)`).join(', ')}. Correct these first, or give them a realistic budget.`, 'budget')
  }
  const under = cats.filter((c) => c.budget && c.left > 0).sort((a, b) => b.left - a.left)
  if (under.length) {
    add('under', 'good', `${under[0].name} has ${euro(under[0].left)} of unused budget`,
      `All under-budget categories together leave ${euro(sum(under, (c) => c.left))}. Move this money only if no large bill is still due.`, 'budget')
  }

  if (s.months.length > 2) {
    const peak = s.months.reduce((a, b) => (b.expense > a.expense ? b : a))
    const driver = cats.map((c) => ({ name: c.name, value: c.byMonth[peak.month - from] })).sort((a, b) => b.value - a.value)[0]
    add('peak', 'info', `${MONTHS[peak.month - 1]} is the most expensive month: ${euro(peak.expense)}`,
      `${driver.name} is ${euro(driver.value)} of it. The median month is ${euro(s.median)}, a better guide than the average (${euro(s.average)}).`)
    const negative = s.months.filter((m) => m.net < 0)
    if (negative.length) {
      add('negative', 'warn', `Expenses exceed income in ${negative.length} month(s)`,
        `${negative.map((m) => `${MONTHS[m.month - 1]} ${euro(m.net)}`).join(', ')}. Keep a cash buffer for these months.`)
    }
  }

  const large = tx.filter((t) => t.category !== FIXED && valueOf(t, person) >= 500)
  if (large.length) {
    const total = sum(large, (t) => valueOf(t, person))
    add('large', 'info', `${large.length} expense(s) of €500 or more add up to ${euro(total)}`,
      `They are ${percent(total / s.expense)} of spending, without ${FIXED}. Plan them as yearly sinking funds, not as monthly costs.`, 'transactions')
  }

  const small = tx.filter((t) => t.category === 'Restaurants & Bars' && valueOf(t, person) < 20)
  if (small.length >= 10) {
    add('small', 'info', `${small.length} small food-and-drink purchases cost ${euro(sum(small, (t) => valueOf(t, person)))}`,
      `Each one is under €20. This is ${euro(sum(small, (t) => valueOf(t, person)) / s.months.length)} per month.`)
  }

  const health = Object.keys(PEOPLE).filter((p) => p !== 'all' && (person === 'all' || p === person)).map((p) => {
    const total = sum(tx.filter((t) => t.category === 'Healthcare'), (t) => t[p])
    return { p, total, credit: Math.max(0, total - 129.11) * 0.19 }
  })
  const credit = sum(health, (h) => h.credit)
  if (credit > 20) {
    add('health', 'info', `Check the Italian 19% tax credit on healthcare: up to ${euro(credit)}`,
      `${health.map((h) => `${PEOPLE[h.p]} ${euro(h.total)}`).join(', ')}. Upper limit: 19% above €129.11 per person, if every item qualifies. Keep receipts and traceable payments, and confirm with your CAF or accountant.`)
  }

  const subs = recurring(model).filter((r) => r.lastMonth >= Math.max(...complete, 1) && r.amount < 100)
  if (subs.length) {
    add('subs', 'info', `${subs.length} small recurring payments cost ${euro(sum(subs, (r) => r.yearly))} per year`,
      `Household figure, at the latest price. Largest: ${subs.slice(0, 3).map((r) => `${r.name} ${cents(r.amount)}`).join(', ')}.`, 'recurring')
  }

  const rank = { bad: 0, warn: 1, info: 2, good: 3 }
  return out.sort((a, b) => rank[a.severity] - rank[b.severity])
}

const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5

/** Problems in the sheet itself. Each finding names its rows, so the user can correct the source. */
export function checks(model) {
  const { transactions: all, year } = model
  const out = []
  const add = (kind, severity, title, text, rows) => out.push({ id: `check:${kind}:${rows.length}:${rows.map((t) => t.id).join('.')}`.slice(0, 80), kind, severity, title, text, rows })
  const steady = new Set(recurring(model).flatMap((r) => r.ids))

  all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
    if (a.amount !== b.amount || a.amount <= 0 || a.paidBy !== b.paidBy) return
    if (steady.has(a.id) && steady.has(b.id)) return
    const [short, long] = [words(a.name), words(b.name)].sort((x, y) => x.length - y.length)
    if (!short.length || !short.every((w) => long.includes(w))) return
    const close = a.date && b.date && days(a.date, b.date) <= 2
    if (!close && !(a.amount >= 100 && a.month !== b.month)) return
    add('duplicate', 'warn', `Possible duplicate: ${a.name}, ${cents(a.amount)}`,
      close ? 'Same payer and amount, 2 days apart or less.' : 'Same payer and amount in two months. This can be a real instalment.', [a, b])
  }))

  const wrongTab = all.filter((t) => t.date && t.date.slice(0, 7) !== `${year}-${String(t.month).padStart(2, '0')}`)
  if (wrongTab.length) add('wrong-tab', 'warn', `${wrongTab.length} row(s) have a date outside their month tab`, 'Totals follow the tab, not the date. Correct the date or move the row.', wrongTab)
  const undated = all.filter((t) => !t.date)
  if (undated.length) add('undated', 'info', `${undated.length} row(s) have no date`, `They add up to ${euro(sum(undated, (t) => t.amount))} and count in their month tab.`, undated)
  const zero = all.filter((t) => !t.amount)
  if (zero.length) add('zero', 'warn', `${zero.length} row(s) have a zero amount`, 'Add the missing amount or delete the row.', zero)
  const transfers = all.filter((t) => /internal transfer|own account|giroconto|trasferimento/i.test(t.name))
  if (transfers.length) add('transfer', 'warn', `${transfers.length} internal transfer(s) count as an expense`, 'Money moved between your accounts is not spending. It also changes who owes whom.', transfers)
  const split = all.filter((t) => Math.abs(t.personA + t.personB - t.amount) > 0.02)
  if (split.length) add('split', 'bad', `${split.length} row(s) have shares that do not add up to the amount`, 'Check the "Paid for" cell and the two share formulas.', split)
  const names = [PEOPLE.personA, PEOPLE.personB]
  const payer = all.filter((t) => t.amount && !names.includes(t.paidBy))
  if (payer.length) add('payer', 'warn', `${payer.length} row(s) have an unknown payer`, `Use ${names.join(' or ')}, as in the Setup tab. The settlement does not count these rows.`, payer)
  const known = model.sheet.categories
  const unknown = known.length ? all.filter((t) => !known.includes(t.category)) : []
  if (unknown.length) add('category', 'warn', `${unknown.length} row(s) use a category that the sheet's Dashboard does not count`, 'Correct the category name.', unknown)

  for (const list of groupBy(all, (t) => words(t.name).join(' ')).values()) {
    const cats = [...groupBy(list, (t) => t.category).values()].sort((a, b) => b.length - a.length)
    // One odd row against at least 4 consistent ones is a likely slip, not a choice.
    if (cats.length > 1 && cats[0].length >= 4 && list.length - cats[0].length <= 1) {
      add('mixed', 'info', `${list[0].name} is usually ${cats[0][0].category}`, `One row uses ${cats[1][0].category}.`, cats[1])
    }
  }
  return out
}

/** Compares the figures here with the figures that the sheet's own Dashboard tab shows. */
export function reconcile(model) {
  const yearCats = categories(model, { from: 1, to: 12, person: 'all' })
  const months = model.sheet.months.map((m) => {
    const actual = sum(model.transactions.filter((t) => t.month === m.month), (t) => t.amount)
    return { month: m.month, sheet: m.total, app: actual, diff: actual - m.total }
  })
  const budgetLeft = Object.entries(model.sheet.budgetLeft).map(([name, sheet]) => {
    const c = yearCats.find((x) => x.name === name)
    const app = c ? c.yearly - c.total : 0
    return { name, sheet, app, diff: app - sheet }
  })
  return { months, budgetLeft }
}

/** Relative change. Null when a percentage has no meaning: nothing before, or a negative amount on one side. */
export const change = (now, before) => (before > 0 && now >= 0 ? (now - before) / before : null)

/** The latest amount of the same payment last year, or null. A row without a payer also counts. */
export function previousPrice(payment, previous) {
  const key = words(payment.name).join(' ')
  return previous.transactions.filter((t) => words(t.name).join(' ') === key && (!t.paidBy || t.paidBy === payment.paidBy)).at(-1)?.amount ?? null
}

/** Same months of both years, side by side, with the reasons for the difference and the limits of the comparison. */
export function comparison(model, previous, view) {
  const [now, before] = [summary(model, view), summary(previous, view)]
  const [catsNow, catsBefore] = [categories(model, view), categories(previous, view)]
  const cats = [...new Set([...catsNow, ...catsBefore].map((c) => c.name))].map((name) => {
    const pick = (list) => list.find((c) => c.name === name) ?? { total: 0, count: 0 }
    const [n, b] = [pick(catsNow), pick(catsBefore)]
    return { name, now: n.total, before: b.total, diff: n.total - b.total, countNow: n.count, countBefore: b.count }
  }).filter((c) => c.now || c.before).sort((a, b) => b.diff - a.diff)

  const { person, from, to } = view
  const y = previous.year
  const findings = []
  const add = (id, severity, title, text) => findings.push({ id, severity, title, text })
  const share = (n, b) => { const c = change(n, b); return c === null ? '' : ` (${c > 0 ? '+' : ''}${percent(c)})` }

  const extra = now.expense - before.expense
  add('expense', extra > before.expense * 0.05 ? 'bad' : extra > 0 ? 'warn' : 'good', `Expenses are ${euro(Math.abs(extra))} ${extra > 0 ? 'higher' : 'lower'} than in ${y}${share(now.expense, before.expense)}`,
    `${euro(now.expense)} against ${euro(before.expense)} in the same months.`)

  const incomeGap = now.income - before.income
  const mine = Object.entries(incomeColumns()).filter(([, k]) => person === 'all' || (person === 'personB') === (k === 'personB'))
  const total = (m, k) => sum(m.income.filter(inRange(from, to)), (r) => r[k])
  const sources = mine.map(([name, k]) => ({ name, diff: total(model, k) - total(previous, k) })).filter((x) => Math.abs(x.diff) >= 1).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
  add('income', incomeGap < 0 ? 'warn' : 'good', `Income is ${euro(Math.abs(incomeGap))} ${incomeGap < 0 ? 'lower' : 'higher'} than in ${y}${share(now.income, before.income)}`,
    sources.length ? `By source: ${sources.map((x) => `${x.name} ${signed(x.diff)}`).join(', ')}.` : 'All sources are the same.')

  const lost = before.net - now.net
  if (lost > 0) {
    const fromExpense = Math.max(0, extra)
    const fromIncome = Math.max(0, -incomeGap)
    add('savings', 'bad', `You saved ${euro(lost)} less than in ${y}`,
      `Higher expenses explain ${percent(fromExpense / (fromExpense + fromIncome))} of the loss and lower income ${percent(fromIncome / (fromExpense + fromIncome))}. The savings rate moved from ${percent(before.rate)} to ${percent(now.rate)}.`)
  } else add('savings', 'good', `You saved ${euro(-lost)} more than in ${y}`, `The savings rate moved from ${percent(before.rate)} to ${percent(now.rate)}.`)

  const list = (items) => items.map((c) => `${c.name} ${signed(c.diff)}${share(c.now, c.before)}`).join(', ')
  const up = cats.filter((c) => c.diff > 0).slice(0, 4)
  const down = cats.filter((c) => c.diff < 0).reverse().slice(0, 3)
  if (up.length) add('up', 'info', `${up[0].name} increased the most`, `${list(up)}.`)
  if (down.length) add('down', 'good', `${down[0].name} decreased the most`, `${list(down)}.`)

  // Separates "more purchases" from "more expensive purchases".
  for (const name of ['Groceries', 'Restaurants & Bars']) {
    const c = cats.find((x) => x.name === name)
    if (!c?.countNow || !c.countBefore) continue
    const [a, b] = [c.now / c.countNow, c.before / c.countBefore]
    add(`habit-${name}`.replace(/\W+/g, '-'), 'info', `${name}: ${c.countNow} purchases against ${c.countBefore}`,
      `The average purchase is ${cents(a)} against ${cents(b)}${share(a, b)}.`)
  }

  const caveats = []
  const rows = range(1, 12).map((m) => previous.transactions.filter((t) => t.month === m).length)
  const thin = range(from, to).filter((m) => rows[m - 1] < median(rows) / 2)
  if (thin.length) caveats.push(`${thin.map((m) => `${MONTHS[m - 1]} ${y} has only ${rows[m - 1]} rows`).join(', ')}. The usual number is ${median(rows)}, so daily expenses are probably missing and ${y} looks too low.`)
  const fresh = cats.filter((c) => c.now && !previous.transactions.some((t) => t.category === c.name))
  if (fresh.length) {
    caveats.push(`${y} has no ${fresh.map((c) => c.name).join(' or ')} category.`)
  }
  const gap = sum(previous.transactions.filter(inRange(from, to)), (t) => t.amount - t.personA - t.personB)
  if (Math.abs(gap) > 0.5 && person !== 'all') caveats.push(`Some ${y} rows have an incomplete split: ${euro(gap)} belong to neither person.`)
  return { now, before, cats, sources, findings, caveats }
}

/** Income sources and uses of the money for the flow chart. Both sides have the same total. */
export function moneyFlow(model, view, limit = 8) {
  const { income, expense, net } = summary(model, view)
  const rows = model.income.filter(inRange(view.from, view.to))
  const sources = Object.entries(incomeColumns())
    .filter(([, k]) => view.person === 'all' || (view.person === 'personB') === (k === 'personB'))
    .map(([name, k]) => ({ name, value: sum(rows, (r) => r[k]) })).filter((x) => x.value > 0)
  if (net < 0) sources.push({ name: 'From savings', value: -net })
  const top = categories(model, view).filter((c) => c.total > 0).slice(0, limit)
  // Refunds larger than the expenses of a category stay in this rest, so the two sides stay equal.
  const rest = expense - sum(top, (c) => c.total)
  const uses = top.map((c) => ({ name: c.name, value: c.total, pick: true }))
  if (rest > 0.005) uses.push({ name: 'Other categories', value: rest })
  if (net > 0) uses.unshift({ name: 'Saved', value: net, saved: true })
  return { sources, uses, total: Math.max(income, expense) }
}

/** Steps from last year's savings to this year's: income sources first, then the largest category changes. */
export function savingsSteps({ now, before, cats, sources }, years, limit = 6) {
  const top = [...cats].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, limit)
  const parts = [...sources.map((x) => ({ name: x.name, delta: x.diff, pick: false })), ...top.map((c) => ({ name: c.name, delta: -c.diff }))]
  const rest = now.net - before.net - sum(parts, (x) => x.delta)
  if (Math.abs(rest) > 0.005) parts.push({ name: 'Other changes', delta: rest, pick: false })
  let at = before.net
  return [
    { name: `Saved in ${years[0]}`, from: 0, to: before.net, total: true, pick: false },
    ...parts.map(({ name, delta, pick }) => ({ name, pick, from: at, to: (at += delta) })),
    { name: `Saved in ${years[1]}`, from: 0, to: now.net, total: true, pick: false },
  ]
}

/** Total per dated day, for the tabs of the selected period. */
export function daily(model, { from, to, person }) {
  const dated = model.transactions.filter(inRange(from, to)).filter((t) => t.date && valueOf(t, person))
  return new Map([...groupBy(dated, (t) => t.date)].map(([date, list]) => [date, { total: sum(list, (t) => valueOf(t, person)), count: list.length }]))
}

/** Totals for each day of one month. `category` is optional. `hidden` counts expenses without a date in this month. */
export function byDay(model, { month, person, category }) {
  const values = Array(new Date(Date.UTC(model.year, month, 0)).getUTCDate()).fill(0)
  const prefix = `${model.year}-${String(month).padStart(2, '0')}-`
  let hidden = 0
  for (const t of model.transactions) {
    if (t.month !== month || (category && t.category !== category) || !valueOf(t, person)) continue
    if (t.date?.startsWith(prefix)) values[Number(t.date.slice(8)) - 1] += valueOf(t, person)
    else hidden++
  }
  return { values, hidden }
}

/** The label of an expense that will probably not return. The plan for next year leaves these expenses out. */
export const EXCEPTIONAL = 'exceptional'
export const isExceptional = (note) => Boolean(note?.labels.some((l) => l.toLowerCase() === EXCEPTIONAL))
/** The model without exceptional expenses. Use it for next year only. The figures of this year keep every expense. */
export const repeatable = (model, notes) => ({ ...model, transactions: model.transactions.filter((t) => !isExceptional(notes[t.id])) })

/** A payment of this size outside the fixed costs is a one-off, unless it returns each month. */
const ONE_OFF = 300

/**
 * Next year's budget against real behaviour.
 * Pace: average complete month × 12. New costs: budget lines without a category today, so they have no history.
 * `steps` goes from the planned savings to the savings when nothing changes.
 */
export function planning(model, previous, complete, person, contracts = {}) {
  const next = model.nextBudget
  if (!next || !complete.length) return null
  const [from, to] = [complete[0], complete.at(-1)]
  const past = new Map((previous ? categories(previous, { from: 1, to: 12, person }) : []).map((c) => [c.name, c.total]))
  const byId = new Map(model.transactions.map((t) => [t.id, t]))
  const active = recurring(model).filter((r) => r.lastMonth >= to).map((r) => ({ ...r, yearly: valueOf(byId.get(r.ids.at(-1)), person) * activeMonths(next.year, contracts[r.key]?.end) }))
  const cats = categories(model, { from, to, person }).map((c) => ({
    ...c, pace: c.average * 12, gap: c.next - c.average * 12,
    before: previous ? past.get(c.name) ?? 0 : null,
    committed: sum(active.filter((r) => r.category === c.name), (r) => r.yearly),
  })).filter((c) => c.pace || c.next).sort((a, b) => a.gap - b.gap)
  const known = cats.filter((c) => c.name !== 'Unassigned')
  const added = next.lines.filter((l) => l.category === 'Unassigned').map((l) => ({ label: l.label, yearly: l.yearly * SHARE[person] }))

  const newCosts = sum(added, (l) => l.yearly)
  const pace = sum(known, (c) => c.pace)
  const budget = sum(known, (c) => c.next)
  const incomeNow = sum(model.income, (r) => incomeOf(r, person))
  // The sheet has one income plan for the household, not one per person.
  const incomePlan = person === 'all' ? next.totals.income ?? incomeNow : incomeNow
  const planned = incomePlan - budget - newCosts
  const unchanged = incomeNow - pace - newCosts

  const parts = known.filter((c) => c.gap < 0).slice(0, 6).map((c) => ({ name: c.name, delta: c.gap }))
  if (Math.abs(incomeNow - incomePlan) > 0.5) parts.unshift({ name: `Income as in ${model.year}`, delta: incomeNow - incomePlan, pick: false })
  const rest = unchanged - planned - sum(parts, (x) => x.delta)
  if (Math.abs(rest) > 0.5) parts.push({ name: 'Other categories', delta: rest, pick: false })
  let at = planned
  const steps = [
    { name: 'Savings plan', from: 0, to: planned, total: true, pick: false },
    ...parts.map(({ name, delta, pick }) => ({ name, pick, from: at, to: (at += delta) })),
    { name: 'If nothing changes', from: 0, to: unchanged, total: true, pick: false }]

  const findings = []
  const add = (id, severity, title, text, link) => findings.push({ id, severity, title, text, link })
  const list = (items, f) => items.map(f).join(', ')
  const y = next.year

  if (budget < pace) add('cut', 'bad', `Your current categories must shrink by ${percent((pace - budget) / pace)}`,
    `They have ${euro(budget)} in ${y}, and you spend at a pace of ${euro(pace)}. That is ${euro((pace - budget) / 12)} less each month.${newCosts ? ` The total budget hides this, because it includes new costs: ${list(added, (l) => `${l.label} ${euro(l.yearly)}`)}.` : ''}`)

  const target = Math.max(0, planned)
  const kept = (incomeNow - pace) / 12
  if (unchanged < target) add('stress', unchanged < target / 2 ? 'bad' : 'warn', `If nothing changes, you save ${euro(unchanged)}, not ${euro(planned)}`,
    `The plan needs ${euro(planned / 12)} per month. This year you save about ${euro(kept)} per month${newCosts ? `, before ${euro(newCosts / 12)} per month of new costs` : ''}.`)

  if (incomePlan > incomeNow * 1.01) {
    const pay = (m) => sum(m.income, (r) => r.personB + r.personA)
    const growth = previous && change(pay(model), pay(previous))
    add('income', 'warn', `The plan needs ${euro(incomePlan - incomeNow)} more income (+${percent((incomePlan - incomeNow) / incomeNow)})`,
      `${growth === null || growth === undefined ? '' : `Regular pay changed by ${percent(growth)} this year. `}Without the increase, the same budget saves ${euro(planned - incomePlan + incomeNow)}. Count this money only when it is certain.`)
  }

  const low = known.filter((c) => c.before && c.next < Math.min(c.before, c.pace) * 0.95 && c.name !== FIXED)
  if (low.length) add('low', 'warn', `${low.length} budget(s) are lower than your spending in both years`,
    `${list(low, (c) => `${c.name} ${euro(c.next)} (lowest year ${euro(Math.min(c.before, c.pace))})`)}. You have no year that proves these amounts. Raise them, or decide what you stop.`)

  const steady = known.filter((c) => c.name !== FIXED && c.committed <= c.next && c.next > 0 && c.median * 12 > c.next * 1.25).sort((a, b) => (b.median * 12 - b.next) - (a.median * 12 - a.next)).slice(0, 4)
  if (steady.length) add('habit', 'bad', `${steady[0].name} is a habit, not a one-off`,
    `At a typical month, these budgets end early: ${list(steady, (c) => `${c.name} in ${MONTHS[Math.floor(c.next / c.median)]} (${euro(c.median)} per month)`)}.`)

  const locked = known.filter((c) => c.committed > c.next)
  for (const c of locked) add(`locked-${c.name}`.replace(/\W+/g, '-'), 'bad', `${c.name}: fixed payments are already higher than the budget`,
    `${list(active.filter((r) => r.category === c.name), (r) => `${r.name} ${euro(r.yearly)}`)} per year against ${euro(c.next)}. If a payment ends during ${y}, the need is lower. Check its last date.`, 'recurring')

  const fixed = known.find((c) => c.name === FIXED)
  if (fixed && fixed.gap < 0) add('fixed', 'warn', `${FIXED} is ${euro(-fixed.gap)} short`,
    `${euro(fixed.committed)} is in recurring payments. That leaves ${euro(fixed.next - fixed.committed)} for bills and building costs, and this year they cost ${euro(fixed.pace - fixed.committed)}. You cannot save this with better habits. Increase the budget or change a contract.`)

  const repeated = new Set(recurring(model).flatMap((r) => r.ids))
  const large = model.transactions.filter(inRange(from, to)).filter((t) => t.amount >= ONE_OFF && t.category !== FIXED && !repeated.has(t.id) && valueOf(t, person) > 0)
  if (large.length) {
    const cost = sum(large, (t) => valueOf(t, person))
    const top = [...groupBy(large, (t) => t.name)].map(([name, rows]) => ({ name, value: sum(rows, (t) => valueOf(t, person)) })).sort((a, b) => b.value - a.value).slice(0, 3)
    add('reserve', 'info', `${large.length} large one-off payments cost ${euro(cost)}`,
      `The largest are ${list(top, (t) => `${t.name} ${euro(t.value)}`)}. Mark the payments that will not return as exceptional, and the plan leaves them out. For the others, a reserve of ${euro(cost / complete.length)} per month pays for a year like this one.`, 'transactions')
  }

  const incomes = model.income.map((r) => ({ month: r.month, value: incomeOf(r, person) }))
  const normal = median(incomes.map((r) => r.value))
  const peaks = incomes.filter((r) => r.value > normal * 1.4)
  if (peaks.length) {
    const extra = sum(peaks, (r) => r.value - normal)
    add('peaks', 'good', `${list(peaks, (r) => MONTHS[r.month - 1])} bring ${euro(extra)} more than normal months`,
      `Move this money to savings on the day it arrives. ${planned > 0 ? `It covers ${percent(Math.min(1, extra / planned))} of the savings plan.` : ''}`)
  }

  const spare = known.map((c) => ({ ...c, gap: c.next - c.pace })).filter((c) => c.gap > 50).sort((a, b) => b.gap - a.gap)
  if (spare.length) add('spare', 'good', `${spare.length} budget(s) have room: ${euro(sum(spare, (c) => c.gap))}`,
    `${list(spare, (c) => `${c.name} +${euro(c.gap)}`)}. Move this money to a budget that is too low before you look for new cuts.`)

  const order = { bad: 0, warn: 1, info: 2, good: 3 }
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  return { cats, pace, budget, newCosts, incomeNow, incomePlan, planned, unchanged, steps, findings }
}

/**
 * Items for the playground: each income and each cost, with the amounts of three known situations.
 * `floor` is the part in recurring payments. A fit to a goal does not cut it.
 */
export function playground(model, previous, complete, contracts = {}) {
  const plan = planning(model, previous, complete, 'all', contracts)
  if (!plan) return null
  // The sheet plans one income for the household. Split it like this year's income.
  const growth = plan.incomeNow ? plan.incomePlan / plan.incomeNow : 1
  const yearly = (m, who) => sum(m.income, (r) => incomeOf(r, who))
  const incomes = ['personA', 'personB'].map((who) => ({
    id: `income-${who}`, name: PEOPLE[who], income: true, budget: yearly(model, who) * growth, pace: yearly(model, who), before: previous ? yearly(previous, who) : null,
  }))
  const costs = plan.cats.filter((c) => c.name !== 'Unassigned').sort((a, b) => b.pace - a.pace)
    .map((c) => ({ id: c.name, name: c.name, budget: c.next, pace: c.pace, before: c.before, floor: c.committed, locked: c.name === FIXED }))
  const added = model.nextBudget.lines.filter((l) => l.category === 'Unassigned')
    .map((l) => ({ id: `new-${l.label}`, name: l.label, budget: l.yearly, pace: l.yearly, before: previous ? 0 : null, floor: 0, locked: true, added: true }))
  return { items: [...incomes, ...costs, ...added], goal: Math.max(0, plan.planned) }
}

export function balance(items, values) {
  const income = sum(items.filter((i) => i.income), (i) => values[i.id])
  const expense = sum(items.filter((i) => !i.income), (i) => values[i.id])
  return { income, expense, saved: income - expense }
}

/** Cuts the open costs by one common share to reach the goal. `cut` is that share; more than 1 means that cuts are not enough. */
export function fitToGoal(items, values, locked, goal) {
  const gap = goal - balance(items, values).saved
  const open = items.filter((i) => !i.income && !locked.includes(i.id))
  const free = (i) => Math.max(0, values[i.id] - i.floor)
  const pool = sum(open, free)
  const cut = gap <= 0.5 ? 0 : pool ? gap / pool : Infinity
  return { cut, values: { ...values, ...Object.fromEntries(open.map((i) => [i.id, values[i.id] - free(i) * Math.min(1, cut)])) } }
}

/** Reads a typed amount, such as "1.500,50", "€1,500.50" or "1500". A last separator with one or two digits is the decimal sign. Returns null when the text is not an amount. */
export function parseAmount(text) {
  const clean = text.replace(/[€\s]/g, '')
  if (!/^\d[\d.,]*$/.test(clean)) return null
  const [, whole, decimals = ''] = clean.match(/^(.*?)(?:[.,](\d{1,2}))?$/)
  return Number(`${whole.replace(/[.,]/g, '')}.${decimals || 0}`)
}
