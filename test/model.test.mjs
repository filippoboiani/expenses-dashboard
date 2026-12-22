// Invented data only. Never put real expenses in this file.
import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as A from '../docs/analytics.js'
import * as D from '../docs/decisions.js'
import { demoData, demoSheet } from '../docs/demo.js'
import { fetchSheet } from '../google.mjs'
import { TABS, values } from '../docs/layout.js'
import { template, workbook } from '../scripts/template.mjs'
import { parseSheet, toDate, toNumber } from '../docs/sheet.js'
import { annotate, cleanPlanning, pickYears } from '../docs/store.js'
import { readXlsx } from '../docs/xlsx.js'

const row = (date, name, category, paidBy, paidFor, amount) => {
  const f = { Both: 0.6, Alex: 1, Sam: 0 }[paidFor]
  return [date, name, category, paidBy, paidFor, amount * f, amount * (1 - f), amount]
}
const tab = (...rows) => [['Month'], [], ['Date', 'Expense'], ...rows, ['', '', '', '', '', 0, 0, 0]]
const setup = (year) => [['Setup'], ['Year', year], ['First person', 'Alex'], ['Second person', 'Sam'], ["First person's part of shared costs", 0.6]]
const raw = {
  title: 'Test 2026',
  syncedAt: '2026-04-01T00:00:00Z',
  ranges: {
    Setup: setup(2026),
    Jan: tab(
      ['1/1/2026', 'Streaming', 'Shopping', 'Alex', 'Both', '€8.40', '€5.60', '€14.00'],
      row('1/5/2026', 'Market', 'Groceries', 'Alex', 'Both', 100)),
    Feb: tab(
      row('2/1/2026', 'Streaming', 'Shopping', 'Alex', 'Both', 14),
      row('2/3/2026', 'Bar', 'Shopping', 'Sam', 'Sam', 50),
      // A row without share formulas.
      ['2/4/2026', 'Bar', 'Shopping', 'Sam', 'Sam', '', '', 50]),
    Mar: tab(row('3/1/2026', 'Streaming', 'Shopping', 'Alex', 'Both', 14)),
    Dashboard: [
      ['Month', 'Expenses', 'Alex', 'Sam', 'Groceries', 'Shopping', ''],
      ['Jan', 114, 68.4, 45.6, 100, 14],
      ...Array.from({ length: 11 }, () => ['x', 0, 0, 0, 0, 0]),
      ['Budget left', '', '', '', 1100, -999],
    ],
    Income: [['Month', 'Alex', 'Sam', 'Alex extra', 'Alex freelance'], ...Array.from({ length: 12 }, () => ['x', 2000, 1000, 0, 0])],
    Budget: [
      ['Line', 'Category', 2026, 2027], ['Planned income', '', 36000], ['Planned savings', '', 34080],
      ['Groceries', 'Groceries', '€1,200', '€2,400'], ['Shopping', 'Shopping', 600], ['Mystery', '', 120],
    ],
  },
}
const model = parseSheet(raw)
A.setup(model)
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.001, `${a} is not ${b}`)

test('cells: formatted and raw values give the same result', () => {
  assert.deepEqual(['€1,000.00', '-€90.80', '', '-', 'abc', 12.5].map(toNumber), [1000, -90.8, null, null, null, 12.5])
  assert.deepEqual([46023, '1/5/2026', ''].map(toDate), ['2026-01-01', '2026-01-05', null])
})

test('parseSheet skips filler rows and keeps every budget line', () => {
  assert.equal(model.transactions.length, 6)
  assert.equal(new Set(model.transactions.map((t) => t.id)).size, 6)
  assert.equal(model.budget.lines.find((l) => l.label === 'Mystery').category, 'Unassigned')
  assert.equal(model.nextBudget.year, 2027)
})

test('completeMonths leaves out open months and months with only recurring rows', () => {
  assert.deepEqual(A.completeMonths(model, new Date(2026, 1, 20)), [1])
  assert.deepEqual(A.completeMonths(model, new Date(2026, 5, 1)), [1, 2])
})

test('summary and settlement', () => {
  const all = A.summary(model, { from: 1, to: 2, person: 'all' })
  assert.deepEqual([all.expense, all.income, all.budget], [228, 6000, 320])
  near(A.summary(model, { from: 1, to: 2, person: 'personA' }).expense, 76.8)
  near(A.settlement(model, 1).at(-1).balance, 45.6)
})

test('byDay spreads one month over its days', () => {
  const all = A.byDay(model, { month: 1, person: 'all' })
  assert.deepEqual([all.values.length, all.values[0], all.values[4], all.hidden], [31, 14, 100, 0])
  assert.deepEqual(A.byDay(model, { month: 1, person: 'all', category: 'Groceries' }).values.filter(Boolean), [100])
  const undated = { ...model, transactions: model.transactions.map((t) => ({ ...t, date: null })) }
  assert.equal(A.byDay(undated, { month: 2, person: 'personA' }).hidden, 1)
})

test('recurring, duplicates and reconciliation', () => {
  assert.deepEqual(A.recurring(model).map((r) => r.name), ['Streaming'])
  assert.deepEqual(A.checks(model).map((c) => c.kind), ['duplicate'])
  assert.deepEqual(A.reconcile(model).budgetLeft.filter((b) => Math.abs(b.diff) > 1).map((b) => b.name), ['Shopping'])
})

test('comparison uses the same months, explains savings and flags limits', () => {
  const previous = parseSheet({
    title: 'Test 2025',
    ranges: {
      Jan: tab(['1 Jan', 'Streaming', 'Shopping', '', '', 6, 4, 10], ['', 'Market', 'Groceries', '', '', 30, 20, 50]),
      Feb: tab(['', 'Market', 'Groceries', '', '', 24, 16, 40]),
      Mar: tab(['', 'Market', 'Groceries', '', '', 600, 399, 999]),
      Setup: setup(2025),
      Income: raw.ranges.Income,
      Budget: [['Line', 'Category', 2025], ['Planned income'], [], ['Taxes', 'Other', '€600'], ['Rent', 'Rent & Charges', '€1,200'], ['No amount', 'Other', '']],
    },
  })
  assert.deepEqual(previous.budget.lines.map((l) => [l.category, l.yearly]), [['Other', 600], ['Rent & Charges', 1200]])
  const c = A.comparison(model, previous, { from: 1, to: 2, person: 'all' })
  assert.deepEqual([c.now.expense, c.before.expense], [228, 100])
  assert.deepEqual(c.cats.map((x) => [x.name, x.diff]), [['Shopping', 118], ['Groceries', 10]])
  assert.match(c.findings.find((f) => f.id === 'savings').text, /expenses explain 100\.0%/)
  assert.equal(A.previousPrice(A.recurring(model)[0], previous), 10)
  assert.deepEqual([A.change(150, 100), A.change(5, 0), A.change(-5, 10)], [0.5, null, null])
})

test('savings steps form a chain from last year to this year', () => {
  const steps = A.savingsSteps({
    now: { net: 40 }, before: { net: 100 }, sources: [{ name: 'Sam', diff: -15 }],
    cats: [{ name: 'A', diff: 50 }, { name: 'B', diff: -10 }, { name: 'C', diff: 5 }],
  }, [2025, 2026], 2)
  assert.deepEqual(steps.map((x) => [x.name, x.from, x.to]), [
    ['Saved in 2025', 0, 100], ['Sam', 100, 85], ['A', 85, 35], ['B', 35, 45], ['Other changes', 45, 40], ['Saved in 2026', 0, 40]])
})

test('money flow has equal sides for each person and limit', () => {
  for (const person of ['all', 'personA', 'personB']) for (const limit of [1, 8]) {
    const { sources, uses } = A.moneyFlow(model, { from: 1, to: 2, person }, limit)
    assert.ok(Math.abs(A.sum(sources, (x) => x.value) - A.sum(uses, (x) => x.value)) < 0.01, `${person}, ${limit}`)
  }
})

test('planning separates new costs and explains the savings gap', () => {
  const nextBudget = {
    year: 2027, totals: { income: 40000 },
    lines: [
      { label: 'Groceries', category: 'Groceries', yearly: 300 }, { label: 'Other', category: 'Other', yearly: 600 },
      { label: 'Transport', category: 'Transport', yearly: 100 }, { label: 'New', category: 'Unassigned', yearly: 1200 }],
  }
  const plan = A.planning({ ...model, nextBudget }, null, [1, 2], 'all')
  // Pace: 228 in two months. Income in the sheet: 36,000.
  assert.deepEqual([plan.pace, plan.budget, plan.newCosts, plan.planned, plan.unchanged], [1368, 1000, 1200, 37800, 33432])
  near(plan.steps.at(-2).to, plan.unchanged)
  const ids = plan.findings.map((f) => f.id)
  assert.ok(['cut', 'stress', 'income'].every((id) => ids.includes(id)), ids.join())
  assert.equal(A.planning(model, null, [], 'all'), null)
})

test('exceptional expenses do not count in the plan for next year', () => {
  const market = model.transactions.find((t) => t.name === 'Market')
  const notes = { [market.id]: { labels: ['Exceptional'] }, other: { labels: ['reimbursable'] } }
  const rest = A.repeatable(model, notes)
  // 228 in two months, minus 100 for Market.
  assert.equal(A.planning(rest, null, [1, 2], 'all').pace, 768)
  assert.equal(A.playground(rest, null, [1, 2]).items.find((i) => i.id === 'Groceries').pace, 0)
  assert.equal(model.transactions.length, 6)
})

test('playground starts from the plan and fits open costs to a goal', () => {
  const nextBudget = {
    year: 2027, totals: { income: 72000 },
    lines: [{ label: 'Groceries', category: 'Groceries', yearly: 3000 }, { label: 'Shopping', category: 'Shopping', yearly: 1000 }, { label: 'New', category: 'Unassigned', yearly: 1200 }],
  }
  const { items, goal } = A.playground({ ...model, nextBudget }, null, [1, 2])
  const values = Object.fromEntries(items.map((i) => [i.id, i.budget]))
  // Income doubles from 36,000, and each person keeps the same share of it.
  assert.deepEqual([values['income-personA'], values['income-personB'], goal], [48000, 24000, 66800])
  assert.equal(A.balance(items, values).saved, goal)
  assert.equal(A.fitToGoal(items, values, [], goal).cut, 0)
  const fit = A.fitToGoal(items, values, ['new-New'], goal + 1000)
  near(A.balance(items, fit.values).saved, goal + 1000)
  assert.equal(fit.values['new-New'], 1200)
  assert.ok(fit.values.Shopping >= items.find((i) => i.id === 'Shopping').floor)
  assert.ok(A.fitToGoal(items, values, [], 72001).cut > 1)
})

test('parseAmount reads Italian and English amounts', () => {
  assert.deepEqual(['1500', '1.500', '1,500', '1.500,50', '€1,500.5', '250,5', '1.234.567', '0', '', '-5', 'abc', '1e9'].map(A.parseAmount),
    [1500, 1500, 1500, 1500.5, 1500.5, 250.5, 1234567, 0, null, null, null, null])
})

test('track shows what each category can still spend', () => {
  const rows = D.track(model, D.sheetPlan(model), [1, 2], 'all')
  const shopping = rows.find((r) => r.name === 'Shopping')
  // 142 of 600 is spent, and ten months are open.
  assert.deepEqual([shopping.target, shopping.spent, shopping.perMonth], [600, 142, 45.8])
  assert.equal(rows.find((r) => r.name === 'Mystery').spent, 0)
  assert.equal(D.track(model, D.sheetPlan(model), [], 'personA').find((r) => r.name === 'Mystery').expected, 72)
})

test('cashFlow uses past timing, events and real months', () => {
  const plan = { year: 2027, items: [
    { id: 'income-personA', name: 'Alex', income: true, amount: 24000 },
    { id: 'Groceries', name: 'Groceries', amount: 1200 }, { id: 'new-x', name: 'x', amount: 5000 }] }
  const events = [{ year: 2027, start: 3, monthly: 100, once: 500, lost: 1000, months: 2, replaces: 'new-x' }, { year: 2030, start: 1, monthly: 9e9, once: 0, lost: 0 }]
  const flow = D.cashFlow({ model, previous: null, complete: [1, 2], plan, events, opening: 50 })
  near(flow.saved, 24000 - 1200 - 10 * 100 - 500 - 2000)
  near(flow.end, flow.saved + 50)
  // Groceries appear only in January. Open months get the average of the known months.
  assert.ok(flow.months[0].expense > flow.months[3].expense - 100 && flow.months[1].expense === 0)
  assert.deepEqual([flow.months[2].income, flow.months[4].income], [1000, 2000])
  const now = D.cashFlow({ model, previous: null, complete: [1, 2], plan: D.sheetPlan(model), events: [] })
  assert.deepEqual([now.months[0].expense, now.months[0].done, now.months[2].done], [114, true, false])
  const poor = D.cashFlow({ model, previous: null, complete: [], plan: { year: 2027, items: [{ id: 'a', name: 'a', amount: 1200 }] }, events: [], opening: 200 })
  near(poor.needed, 1200)
  near(poor.low.balance, -1000)
})

test('safety, habits, tax credit and contract dates', () => {
  const safe = D.safety(model, [1, 2], 1000)
  assert.equal(safe.cases.find((c) => c.stops === 'personB').normal, Infinity)
  near(safe.cases.find((c) => c.stops === 'both').normal, 1000 / 114)

  for (const h of D.habits(model, model, { from: 1, to: 2, person: 'all' })) near(h.diff, 0)
  const cheaper = { ...model, transactions: model.transactions.filter((t) => t.row !== 6).map((t) => ({ ...t, amount: t.amount / 2 })) }
  const bar = D.habits(model, cheaper, { from: 2, to: 2, person: 'all' }).find((h) => h.name === 'Shopping')
  assert.deepEqual([bar.diff, bar.often, bar.price, bar.fewer], [75, 37.5, 37.5, { every: 'month', yearly: 600 }])

  const t = (name, personA, personB, category = 'Healthcare') => ({ id: name, name, category, personA, personB, amount: personA + personB })
  const tax = D.taxCredit({ transactions: [t('Dentist', 329.11, 0), t('Vitamins', 100, 0), t('Course', 0, 229.11, 'Other')] }, { dentist: true, vitamins: false }, { Course: { labels: ['Deductible'] } })
  near(tax.confirmed.personA, 38)
  near(tax.possible.personB, 19)

  assert.deepEqual([A.activeMonths(2027, undefined), A.activeMonths(2027, '2027-03'), A.activeMonths(2027, '2026-12'), A.activeMonths(2027, '2029-01')], [12, 3, 0, 12])
  const due = D.dueContracts([{ key: 'a' }, { key: 'b' }, { key: 'c' }], { a: { review: '2027-01-10' }, b: { end: '2027-02' }, c: { end: '2026-01', review: '' } }, new Date(2026, 11, 31))
  assert.deepEqual(due.map((d) => [d.key, d.kind, d.days]), [['a', 'review', 10], ['b', 'end', 59]])
})

test('the demo and both .xlsx files parse and reconcile', async () => {
  const demo = demoData()
  const open = async (tabs) => {
    const file = workbook(tabs)
    return readXlsx(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), TABS)
  }
  const example = parseSheet({ title: 'x', ranges: await open(demoSheet(2026, 11, 5)) })
  for (const m of [parseSheet(demo.raw), parseSheet(demo.previous), example]) {
    const { months, budgetLeft } = A.reconcile(m)
    assert.ok(months.every((x) => Math.abs(x.diff) < 0.02) && budgetLeft.every((b) => Math.abs(b.diff) < 1))
    assert.ok(m.transactions.every((t) => Math.abs(t.personA + t.personB - t.amount) < 0.001))
  }
  // The file and the demo give the same model.
  assert.deepEqual(example.transactions, parseSheet(demo.raw).transactions)
  const empty = parseSheet({ title: 'x', ranges: await open(template(2027)) })
  assert.deepEqual([empty.year, empty.people, empty.share, empty.transactions.length, empty.nextBudget], [2027, ['Alex', 'Sam'], 0.5, 4, null])
  assert.equal(A.percent(0 / 0), '–')
  assert.deepEqual(values(template(2027)).Jan[3].slice(5), [350, 350, 700])
  await assert.rejects(readXlsx(new ArrayBuffer(100), TABS), /not an \.xlsx/)
})

test('a wrong sheet and wrong saved data give a clear error', () => {
  const change = (rows) => () => parseSheet({ ...raw, ranges: { ...raw.ranges, Setup: rows } })
  assert.throws(change(undefined), /template/)
  assert.throws(change([['Year', 'x']]), /year/)
  assert.throws(change([...setup(2026).slice(0, 3), ['Second person', 'Alex'], ['part of shared costs', 0.5]]), /two different names/)
  assert.throws(change([...setup(2026).slice(0, 4), ['part of shared costs', 60]]), /0% to 100%/)
  const other = (year) => ({ ...raw, ranges: { ...raw.ranges, Setup: setup(year) } })
  assert.equal(pickYears([other(2025), other(2026)]).previous.ranges.Setup[1][1], 2025)
  assert.throws(() => pickYears([other(2024), other(2026)]), /in a row/)
  assert.throws(() => cleanPlanning({ plans: 5 }), /not valid/)
  assert.throws(() => annotate({}, { id: '__proto__', note: 'x' }), /not valid/)
  assert.deepEqual(annotate({ a: {} }, { id: 'a' }), {})
})

test('fetchSheet signs a read-only token and maps the ranges to tabs', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const dir = await mkdtemp(join(tmpdir(), 'expenses-'))
  t.after(() => rm(dir, { recursive: true }))
  const keyFile = join(dir, 'key.json')
  await writeFile(keyFile, JSON.stringify({ client_email: 'a@b.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }))
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('oauth2')) {
      const [head, claims, signature] = init.body.get('assertion').split('.')
      assert.ok(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature, 'base64url'))
      assert.match(JSON.parse(Buffer.from(claims, 'base64url')).scope, /spreadsheets\.readonly$/)
      return Response.json({ access_token: 'token' })
    }
    assert.equal(init.headers.authorization, 'Bearer token')
    if (!url.includes('batchGet')) return Response.json({ properties: { title: raw.title }, sheets: ['Private', ...Object.keys(raw.ranges)].map((title) => ({ properties: { title } })) })
    const tabs = new URL(url).searchParams.getAll('ranges').map((r) => r.match(/^'(.+)'!/)[1])
    assert.ok(!tabs.includes('Private'))
    return Response.json({ valueRanges: tabs.map((x) => ({ values: raw.ranges[x] })) })
  })
  assert.equal(parseSheet(await fetchSheet({ sheetId: 'x', keyFile })).transactions.length, 6)
})
