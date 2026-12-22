// Pure functions for decisions: plan tracking, cash flow, safety, habits, tax credit and contract dates.
import { FIXED, MONTHS, PEOPLE, SHARE, categories, incomeOf, median, monthly, recurring, sum, valueOf, words } from './analytics.js'

const ALL = MONTHS.map((_, i) => i + 1)
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The user's own planning data. The app keeps it beside the notes, never in the sheet. */
export const emptyPlanning = () => ({ plans: [], active: null, balances: {}, events: [], contracts: {}, tax: {} })

// --- Plans ----------------------------------------------------------------------

/** This year's budget and income of the sheet, in the form of a plan. */
export function sheetPlan(model) {
  const costs = Map.groupBy(model.budget.lines, (l) => (l.category === 'Unassigned' ? l.label : l.category))
  return {
    name: `${model.year} budget`, year: model.year, goal: model.budget.totals.savings ?? null,
    items: [
      ...['personA', 'personB'].map((who) => ({ id: `income-${who}`, name: PEOPLE[who], income: true, amount: sum(model.income, (r) => incomeOf(r, who)) })),
      ...[...costs].map(([name, lines]) => ({ id: name, name, amount: sum(lines, (l) => l.yearly) }))],
  }
}

export const planTotals = ({ items }) => {
  const income = sum(items.filter((i) => i.income), (i) => i.amount)
  const expense = sum(items.filter((i) => !i.income), (i) => i.amount)
  return { income, expense, saved: income - expense }
}

/** The plan in use for a year: the plan that the user chose, or the budget of the sheet. */
export const planOf = (planning, model) =>
  planning.plans.find((p) => p.id === planning.active && p.year === model.year) ?? sheetPlan(model)

/**
 * What each category can still spend this year.
 * `expected` keeps complete months as they are and puts the typical month in each open month.
 */
export function track(model, plan, complete, person) {
  const open = 12 - complete.length
  const actual = categories(model, { from: 1, to: 12, person })
  const targets = plan.items.filter((i) => !i.income).map((i) => ({ name: i.name, target: i.amount * SHARE[person] }))
  const extra = actual.filter((c) => c.total && !targets.some((t) => same(t.name, c.name))).map((c) => ({ name: c.name, target: 0 }))
  return [...targets, ...extra].map(({ name, target }) => {
    const byMonth = actual.find((c) => same(c.name, name))?.byMonth ?? ALL.map(() => 0)
    const spent = sum(byMonth)
    const typical = complete.length ? median(complete.map((m) => byMonth[m - 1])) : target / 12
    const expected = sum(ALL, (m) => (complete.includes(m) ? byMonth[m - 1] : Math.max(byMonth[m - 1], typical)))
    const left = target - spent
    return {
      name, target, spent, left, typical, expected, perMonth: open ? Math.max(0, left) / open : 0,
      state: left < -0.5 ? 'over' : expected > target * 1.02 + 1 ? 'risk' : 'ok',
    }
  }).sort((a, b) => (a.target - a.expected) - (b.target - b.expected))
}

// --- Cash flow --------------------------------------------------------------------

/** Twelve weights that add up to 1. A month without data gets the average of the others. */
function shape(sources) {
  const seen = ALL.map((m) => sources.map((f) => f(m)).filter((v) => v !== null))
  const known = seen.filter((v) => v.length).map((v) => Math.max(0, sum(v) / v.length))
  const middle = known.length ? sum(known) / known.length : 0
  const weights = seen.map((v) => (v.length ? Math.max(0, sum(v) / v.length) : middle))
  const total = sum(weights)
  return weights.map((w) => (total ? w / total : 1 / 12))
}

/**
 * Month by month for one plan. The months of the last two years give the timing of each cost.
 * Complete months of the current year use the real amounts.
 * Events: { year, start, monthly, once, lost, months, replaces }. `lost` is income per month, for `months` months.
 */
export function cashFlow({ model, previous, complete, plan, events, opening = 0 }) {
  const sources = [[model, complete], ...(previous ? [[previous, ALL]] : [])]
  const past = sources.map(([m, months]) => [new Map(categories(m, { from: 1, to: 12, person: 'all' }).map((c) => [c.name.toLowerCase(), c.byMonth])), months])
  const mine = events.filter((e) => e.year === plan.year)
  const replaced = new Set(mine.map((e) => e.replaces).filter(Boolean))
  const items = plan.items.filter((i) => !replaced.has(i.id)).map((i) => {
    const who = i.id.replace('income-', '')
    const weights = i.income
      ? shape([(m) => incomeOf(model.income[m - 1], who)])
      : shape(past.map(([cats, months]) => (m) => (months.includes(m) ? cats.get(i.name.toLowerCase())?.[m - 1] ?? 0 : null)))
    return { ...i, byMonth: weights.map((w) => w * i.amount) }
  })
  const real = plan.year === model.year ? monthly(model, { from: 1, to: 12, person: 'all' }).filter((m) => complete.includes(m.month)) : []
  let balance = opening
  const months = ALL.map((month) => {
    const done = real.find((m) => m.month === month)
    const at = (income) => sum(items.filter((i) => Boolean(i.income) === income), (i) => i.byMonth[month - 1])
    const active = done ? [] : mine.filter((e) => month >= e.start)
    const lost = sum(active.filter((e) => e.lost && (!e.months || month < e.start + e.months)), (e) => e.lost)
    const extra = sum(active, (e) => e.monthly + (month === e.start ? e.once : 0))
    const income = done ? done.income : at(true) - lost
    const expense = done ? done.expense : at(false) + extra
    // The cost that is furthest above its own average explains an expensive month.
    const peak = done ? null : items.filter((i) => !i.income).map((i) => ({ name: i.name, over: i.byMonth[month - 1] - i.amount / 12 })).sort((a, b) => b.over - a.over)[0]
    balance += income - expense
    return { month, income, expense, extra, lost, net: income - expense, balance, done: Boolean(done), peak: peak?.over > 50 ? peak : null }
  })
  const low = months.reduce((a, b) => (b.balance < a.balance ? b : a))
  return { months, low, needed: Math.max(0, opening - low.balance), saved: sum(months, (m) => m.net), end: balance }
}

// --- Safety -----------------------------------------------------------------------

export const ESSENTIAL = [FIXED, 'Groceries', 'Healthcare', 'Transport']

/** How long the savings last when an income stops. Costs are the average complete month. */
export function safety(model, complete, savings) {
  const months = complete.length ? complete : ALL
  const cats = categories(model, { from: months[0], to: months.at(-1), person: 'all' })
  const normal = sum(cats, (c) => c.average)
  const essential = sum(cats.filter((c) => ESSENTIAL.includes(c.name)), (c) => c.average)
  const pay = (who) => median(model.income.map((r) => incomeOf(r, who)))
  const last = (cost, income) => (cost <= income ? Infinity : savings / (cost - income))
  return {
    normal, essential,
    cases: [['personA', pay('personB')], ['personB', pay('personA')], ['both', 0]].map(([stops, income]) => ({ stops, income, normal: last(normal, income), essential: last(essential, income) })),
  }
}

// --- Habits -----------------------------------------------------------------------

/** Splits each change into "more often" and "more expensive". The two parts add up to the full change. Recurring payments are left out. */
export function habits(model, previous, { from, to, person }) {
  const pick = (m) => {
    const steady = new Set(recurring(m).flatMap((r) => r.ids))
    const rows = m.transactions.filter((t) => t.month >= from && t.month <= to && t.category !== FIXED && !steady.has(t.id) && valueOf(t, person))
    return Map.groupBy(rows, (t) => t.category)
  }
  const [now, old] = [pick(model), previous ? pick(previous) : new Map()]
  const count = to - from + 1
  return [...new Set([...now.keys(), ...old.keys()])].map((name) => {
    const side = (map) => { const rows = map.get(name) ?? []; const total = sum(rows, (t) => valueOf(t, person)); return { n: rows.length, total, price: rows.length ? total / rows.length : 0 } }
    const [a, b] = [side(old), side(now)]
    const both = a.n > 0 && b.n > 0
    const often = both ? (b.n - a.n) * (a.price + b.price) / 2 : b.total - a.total
    const perMonth = b.n / count
    // One less is useful only when others remain. Nobody plans fewer doctor visits.
    const weekly = perMonth >= 8
    return {
      name, before: a, now: b, diff: b.total - a.total, often, price: b.total - a.total - often,
      fewer: b.price > 0 && perMonth >= 2 && name !== 'Healthcare' ? { every: weekly ? 'week' : 'month', yearly: b.price * (weekly ? 52 : 12) } : null,
    }
  }).sort((a, b) => b.diff - a.diff)
}

// --- Tax credit --------------------------------------------------------------------

export const TAX = { rate: 0.19, threshold: 129.11, label: 'deductible' }

/** Healthcare expenses by name, and every expense with the label "deductible". `marks` holds the user's decision per name. */
export function taxCredit(model, marks, notes) {
  const labelled = (t) => notes[t.id]?.labels.some((l) => same(l, TAX.label))
  const rows = model.transactions.filter((t) => t.amount > 0 && (t.category === 'Healthcare' || labelled(t)))
  const groups = [...Map.groupBy(rows, (t) => `${labelled(t) ? 'label ' : ''}${words(t.name).join(' ') || t.name}`)].map(([key, list]) => ({
    key, name: list[0].name, count: list.length, labelled: key.startsWith('label '), status: key.startsWith('label ') ? true : marks[key] ?? null,
    personA: sum(list, (t) => t.personA), personB: sum(list, (t) => t.personB), total: sum(list, (t) => t.amount),
  })).sort((a, b) => b.total - a.total)
  const credit = (list) => Object.fromEntries(['personA', 'personB'].map((who) => [who, Math.max(0, sum(list, (g) => g[who]) - TAX.threshold) * TAX.rate]))
  return { groups, confirmed: credit(groups.filter((g) => g.status === true)), possible: credit(groups.filter((g) => g.status !== false)) }
}

// --- Contracts ----------------------------------------------------------------------

const DAY = 864e5
const NOTICE = 60

/** Contracts that end or need a review in the next 60 days, or are late. */
export function dueContracts(list, contracts, today = new Date()) {
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return list.flatMap((r) => {
    const c = contracts[r.key]
    if (!c) return []
    // A payment ends on the last day of its month.
    const end = c.end && Date.UTC(Number(c.end.slice(0, 4)), Number(c.end.slice(5, 7)), 0)
    return [['review', c.review && Date.parse(c.review)], ['end', end]].filter(([kind, t]) => t && t - now <= NOTICE * DAY && (kind === 'review' || t >= now))
      .map(([kind, t]) => ({ ...r, kind, days: Math.round((t - now) / DAY), date: new Date(t).toISOString().slice(0, 10) }))
  }).sort((a, b) => a.days - b.days)
}
