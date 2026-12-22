import * as A from './analytics.js'
import { calendar, chart, dumbbell, flow, h, legend, motion, roll, spark, waterfall } from './charts.js'
import { browserApi } from './browser.js'
import { emptyPlanning } from './decisions.js'
import { planner } from './planner.js'
import { TABS } from './layout.js'
import { playgroundView } from './playground.js'
import { readXlsx } from './xlsx.js'

const { MONTHS, PEOPLE, euro, cents, percent, signed, sum } = A
const $ = (id) => document.getElementById(id)

const state = {
  model: null, previous: null, notes: {}, planning: emptyPlanning(), cash: { year: null, plan: null }, canSync: false, demo: false, hosted: false, complete: [],
  from: 1, to: 12, person: 'all',
  category: '', // Empty: the Categories page shows all expenses.
  tx: { search: '', day: '', category: '', payer: '', label: '', sort: 'date', dir: 1 },
  busy: false, message: '',
}

// --- Data ---------------------------------------------------------------------

// The local server marks the page. Without the mark, the app works in the browser only.
const SERVER = document.documentElement.hasAttribute('data-server')

async function api(path, body) {
  if (!SERVER) return browserApi(path, body)
  const res = await fetch(path, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}` }))
  if (!res.ok) throw new Error(data.error)
  return data
}

function accept({ model, previous, annotations, planning, canSync, demo, hosted }) {
  Object.assign(state, { model, previous, notes: annotations, planning: { ...emptyPlanning(), ...planning }, canSync, demo, hosted })
  document.documentElement.dataset.data = demo ? 'demo' : 'own'
  if (!model) return
  A.setup(model)
  // Keep a period that the user picked. Move only the default period when a sync completes a month.
  const isDefault = state.from === 1 && state.to === (state.complete.at(-1) ?? 12)
  state.complete = A.completeMonths(model)
  if (isDefault) state.to = state.complete.at(-1) ?? 12
}

async function sync() {
  Object.assign(state, { busy: true, message: '' })
  render()
  try {
    accept(await api('/api/sync', {}))
    state.message = 'The data is up to date.'
  } catch (error) {
    state.message = `Sync failed. The page shows the previous data. ${error.message}`
  }
  state.busy = false
  render()
}

const noteOf = (id) => state.notes[id] ?? { note: '', labels: [], dismissed: false }

async function saveNote(id, change) {
  state.notes = await api('/api/annotations', { id, ...noteOf(id), ...change })
  render()
}

/** Adds or removes the label "exceptional" on each expense. Other labels and the note stay. */
async function markExceptional(list, on) {
  try {
    for (const { id } of list) {
      const note = noteOf(id)
      if (A.isExceptional(note) === on) continue
      const labels = on ? [...note.labels, A.EXCEPTIONAL] : note.labels.filter((l) => !A.isExceptional({ labels: [l] }))
      state.notes = await api('/api/annotations', { id, ...note, labels })
    }
    render()
  } catch (error) { alertError(error) }
}
const exceptionalButton = (t) => {
  const on = A.isExceptional(noteOf(t.id))
  return h('button', { id: `exceptional-${t.id}`, class: 'link', 'aria-label': `${on ? 'Remove the exceptional mark' : 'Mark as exceptional'}: ${t.name}, ${cents(t.amount)}`, onclick: () => markExceptional([t], !on) }, on ? 'Not exceptional' : 'Mark as exceptional')
}

/** Shows the change at once, then saves it. A failed save says so. */
function savePlanning(planning) {
  state.planning = planning
  render()
  api('/api/planning', planning).catch(alertError)
}

// --- Dialogs ------------------------------------------------------------------

function openDialog(...content) {
  $('dialog').replaceChildren(...content.filter(Boolean))
  $('dialog').showModal()
}

function noteDialog(id, title, withLabels = false) {
  const current = noteOf(id)
  const known = [...new Set(Object.values(state.notes).flatMap((n) => n.labels))].sort()
  const note = h('textarea', { id: 'note', rows: 4, maxlength: 4000 })
  note.value = current.note
  const labels = h('input', { id: 'labels', placeholder: 'For example: reimbursable, exceptional' })
  labels.value = current.labels.join(', ')
  const error = h('p', { class: 'error', role: 'alert' })
  openDialog(h('form', {
    onsubmit: async (e) => {
      e.preventDefault()
      const list = [...new Set(labels.value.split(',').map((l) => l.trim().slice(0, 40)).filter(Boolean))]
      try {
        await saveNote(id, { note: note.value, labels: list })
        $('dialog').close()
      } catch (err) { error.textContent = `The note is not saved. ${err.message}` }
    },
  },
  h('h2', {}, title),
  h('label', { for: 'note' }, 'Note'), note,
  withLabels && [h('label', { for: 'labels' }, 'Labels, separated by commas'), labels,
    known.length > 0 && h('p', {}, known.map((l) => h('button', {
      type: 'button', class: 'tag', onclick: () => { labels.value = [labels.value.trim().replace(/,$/, ''), l].filter(Boolean).join(', ') },
    }, l)))],
  error,
  h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'btn', onclick: () => $('dialog').close() }, 'Cancel'),
    h('button', { class: 'btn primary' }, 'Save'))))
}

// Google asks the visitor to make a private copy.
const SHEET_COPY = 'https://docs.google.com/spreadsheets/d/15P62gqOIYa8KRgPvPM_SpZG-qSteVM2VCAxch6QYWPY/copy'

/** Opens the sheet from a file, or explains the Google sync. */
function dataDialog() {
  const input = h('input', { id: 'files', type: 'file', accept: '.xlsx', multiple: true })
  const error = h('p', { class: 'error', role: 'alert' })
  const open = async () => {
    error.textContent = ''
    try {
      if (!input.files.length) throw new Error('Select a file first')
      const sheets = await Promise.all([...input.files].map(async (f) => ({ title: f.name.replace(/\.xlsx$/i, ''), syncedAt: new Date().toISOString(), ranges: await readXlsx(await f.arrayBuffer(), TABS) })))
      const data = await api('/api/import', { sheets })
      Object.assign(state, { from: 1, to: 12, complete: [], person: 'all', cash: { year: null, plan: null } })
      accept(data)
      state.to = state.complete.at(-1) ?? 12
      state.message = ''
      $('dialog').close()
      render('enter')
    } catch (e) { error.textContent = `${e.message}.`.replace(/\.\.$/, '.') }
  }
  const reset = async () => {
    if (!confirm('Remove your sheet, notes and plans from this browser?')) return
    accept(await api('/api/reset', {}))
    $('dialog').close()
    render('enter')
  }
  openDialog(
    h('h2', {}, 'Use your own sheet'),
    h('p', { class: 'muted' }, SERVER ? 'The app copies the figures to the data folder on this computer. Nothing goes online.' : 'The page reads the file in this browser. It sends your figures nowhere.'),
    h('ol', {},
      h('li', {}, h('a', { href: SHEET_COPY, target: '_blank', rel: 'noopener' }, 'Copy the Google Sheets template'), ' to your Google Drive. For Excel, ', h('a', { href: 'expenses-template.xlsx', download: '' }, 'download the .xlsx file'), '.'),
      h('li', {}, 'Fill in the tabs Setup, Income and Budget. Then write your expenses in the month tabs.'),
      h('li', {}, 'In Google Sheets, select File, Download, Microsoft Excel (.xlsx). Then open the file here. Add the file of the year before to compare the two years.')),
    h('label', { for: 'files' }, 'One or two .xlsx files'), input, error,
    SERVER && !state.canSync && h('details', { class: 'more' }, h('summary', {}, 'Sync with Google Sheets automatically'), h('p', {}, 'Without a file, the app can read the sheet with a read-only Google key. The README has the steps.')),
    !SERVER && h('p', { class: 'muted' }, 'To run it on your own computer, ', h('a', { href: 'https://github.com/filippoboiani/expenses-dashboard' }, 'get the code on GitHub'), '.'),
    h('div', { class: 'actions' },
      !SERVER && !state.demo && h('button', { class: 'btn', onclick: reset }, 'Remove my data'),
      h('button', { class: 'btn', onclick: () => $('dialog').close() }, 'Close'),
      h('button', { class: 'btn primary', onclick: open }, 'Open')))
}

// --- Shared pieces --------------------------------------------------------------

const card = (title, sub, ...body) => h('section', { class: 'card' }, h('h2', {}, title), sub && h('p', { class: 'sub' }, sub), ...body)
const num = (v, cls = '', change = null) => h('td', { class: `num ${cls}` }, v, change)
const table = (heads, rows, foot) => h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, heads.map((x) => h('th', { scope: 'col', class: x.startsWith('#') ? 'num' : '' }, x.replace('#', ''))))),
  h('tbody', {}, rows), foot && h('tfoot', {}, foot)))
/**
 * Change against the same months of last year, with last year's amount. `good` is the direction that helps: 'up', 'down' or none.
 * The arrow and the sign carry the meaning, so colour is never the only signal.
 * `format` writes last year's amount. Use null where the amount is already next to the percentage.
 */
function trend(now, before, good, short = false, format = euro) {
  if (!state.previous || before === undefined || (short && !now && !before)) return null
  const c = A.change(now, before)
  const y = state.previous.year
  const was = format?.(before)
  const flat = c !== null && Math.abs(c) < (short ? 0.005 : 0.0005)
  const tone = c === null || flat || !good ? '' : (c > 0) === (good === 'up') ? 'good' : 'bad'
  const size = c === null ? '' : Math.abs(c) >= 9.995 ? '>999%' : short ? `${Math.round(Math.abs(c) * 100)}%` : percent(Math.abs(c))
  const arrow = c > 0 ? '▲' : '▼'
  const text = short
    ? [c === null ? 'n/a' : flat ? '=' : `${arrow}\u00a0${size}`, was && h('span', { class: 'was' }, was)]
    : c === null ? [`${y}: ${was}`] : [flat ? 'No change' : `${arrow} ${c > 0 ? '+' : '−'}${size}`, was ? ` vs ${was} in ${y}` : ` vs ${y}`]
  return h('span', { class: `trend ${tone}` }, text)
}
/** The same summary for last year, or an empty object, so that every trend hides when there is no data. */
const lastYear = (v = view()) => (state.previous ? A.summary(state.previous, v) : {})
const lastCategories = () => new Map((state.previous ? A.categories(state.previous, view()) : []).map((c) => [c.name, c]))
/** Total of a category last year. A category that did not exist counts as zero, not as unknown. */
const before = (map, name) => (state.previous ? map.get(name)?.total ?? 0 : undefined)

const kpi = (label, value, delta, tone = '', isText = false, change = null, line = null) => h('div', { class: `kpi${isText ? ' wide' : ''}` },
  h('div', { class: 'label' }, label), roll(h('div', { class: `value${isText ? ' text' : ''}` }, value), label), h('div', { class: `delta ${tone}` }, delta), change, line)
const openCategory = (name) => { state.category = name; location.hash = 'categories' }
const more = (label, ...body) => h('details', { class: 'more' }, h('summary', {}, label), ...body)
const noteText = (id) => noteOf(id).note && h('p', { class: 'note' }, noteOf(id).note)
const noteButton = (id, title, withLabels) => h('button', { class: 'link', 'aria-label': `Note: ${title}`, onclick: () => noteDialog(id, title, withLabels) },
  noteOf(id).note || noteOf(id).labels.length ? 'Edit note' : 'Add note')
const view = () => ({ from: state.from, to: state.to, person: state.person })
const versus = () => (state.previous ? ` The small figures show the change and the amount in the same months of ${state.previous.year}.` : '')
const period = () => (state.from === state.to ? MONTHS[state.from - 1] : `${MONTHS[state.from - 1]}–${MONTHS[state.to - 1]}`)
const labelsOf = (months) => months.map((m) => MONTHS[m.month - 1])

function showTransactions(filter) {
  Object.assign(state.tx, { search: '', day: '', category: '', payer: '', label: '' }, filter)
  // The hash change draws the view. When the view is already open, draw it here.
  if (location.hash === '#transactions') render('change')
  else location.hash = 'transactions'
}

const ICON = { good: '✓', warn: '!', bad: '✕', info: 'i' }
const SEVERITY = { good: 'Good', warn: 'Warning', bad: 'Problem', info: 'Information' }
const finding = (x, ...extra) => h('div', { class: `insight sev-${x.severity}` },
  h('span', { class: 'ico', role: 'img', 'aria-label': SEVERITY[x.severity] }, ICON[x.severity]),
  h('div', {}, h('h3', {}, x.title), h('p', {}, x.text), noteText(x.id), ...extra))

// --- Views ----------------------------------------------------------------------

function overview() {
  const { model, complete } = state
  const s = A.summary(model, view())
  const p = lastYear()
  const prevYear = lastYear({ from: 1, to: 12, person: state.person })
  const f = A.forecast(model, complete, state.person)
  const balance = A.settlement(model, state.to).at(-1).balance
  const labels = labelsOf(s.months)
  const money = A.moneyFlow(model, view())
  const who = state.person === 'all' ? 'You' : PEOPLE[state.person]
  const kept = (n) => roll(h('span', {}, euro(Math.abs(n))), 'hero')
  const byMonth = (f) => [s.months.map(f), p.months?.map(f)]
  const plan = ((model.budget.totals.savings ?? 0) / 12) * A.SHARE[state.person]
  let total = 0
  const saved = s.months.map((m) => (total += m.net))
  const income = { name: 'Income', color: 'var(--income)', values: s.months.map((m) => m.income) }
  const expense = { name: 'Expenses', color: 'var(--expense)', values: s.months.map((m) => m.expense) }
  const lines = [
    { name: 'Saved', color: 'var(--income)', type: 'line', area: true, values: saved },
    { name: `Plan (${euro(plan)} per month)`, dash: true, type: 'line', values: s.months.map((_, i) => plan * (i + 1)) },
  ]
  const found = [...(state.previous ? [{ ...A.comparison(model, state.previous, view()).findings[0], id: 'yoy', link: 'compare' }] : []), ...A.insights(model, view(), complete)].map((x) => finding(
    { ...x, id: `insight:${x.id}` },
    h('p', {}, x.link && h('a', { class: 'link', href: `#${x.link}` }, 'Open details'), noteButton(`insight:${x.id}`, x.title))))
  return [
    h('section', { class: 'hero' },
      s.net >= 0 ? h('h2', {}, `${who} kept `, kept(s.net), ` of ${euro(s.income)}`) : h('h2', {}, `${who} spent `, kept(s.net), ' more than the income'),
      h('p', {}, `${period()} ${model.year}. The savings rate is ${percent(s.rate)}${state.previous ? `, against ${percent(p.rate)} in ${state.previous.year}` : ''}. Select a category to see its expenses.`),
      money.sources.length > 0 && flow({
        label: 'Money flow from income to categories and savings', sources: money.sources.map((x) => ({ ...x, color: 'var(--income)' })),
        uses: money.uses.map((x) => ({ ...x, color: x.saved ? 'var(--income)' : 'var(--expense)' })), onpick: (category) => showTransactions({ category }),
      })),
    h('div', { class: 'kpis' },
      kpi('Income', euro(s.income), `${euro(s.income / s.months.length)} per month`, '', false, trend(s.income, p.income, 'up'), spark(byMonth((m) => m.income)[0], 'var(--income)', byMonth((m) => m.income)[1])),
      kpi('Expenses', euro(s.expense), s.expense > s.budget ? `${euro(s.expense - s.budget)} over budget` : `${euro(s.budget - s.expense)} under budget`, s.expense > s.budget ? 'bad' : 'good', false, trend(s.expense, p.expense, 'down'), spark(byMonth((m) => m.expense)[0], 'var(--expense)', byMonth((m) => m.expense)[1])),
      kpi('Saved', euro(s.net), `${percent(s.rate)} of income`, s.net < 0 ? 'bad' : '', false, trend(s.net, p.net, 'up'), spark(byMonth((m) => m.net)[0], 'var(--income)', byMonth((m) => m.net)[1])),
      kpi('Median month', euro(s.median), `Average ${euro(s.average)}`, '', false, trend(s.median, p.median, 'down')),
      kpi('Fixed costs', percent(s.expense ? s.fixed / s.expense : 0), `${euro(s.fixed)} in ${A.FIXED}`, '', false, trend(s.fixed, p.fixed, 'down')),
      kpi('Year-end savings, estimate', euro(f.net), f.open ? `${f.open} open month(s) at ${euro(f.typical)} and planned income` : 'All months are complete', '', false, trend(f.net, prevYear.net, 'up')),
      kpi(`Settlement, end of ${MONTHS[state.to - 1]}`, A.settlementText(balance), 'Before any repayment outside the sheet', '', true)),
    h('div', { class: 'grid2' },
      card('Income and expenses', `Per month, ${period()}. ${PEOPLE[state.person]}.`, legend([income, expense]), chart({ label: 'Income and expenses per month', labels, series: [income, expense] })),
      card('Cumulative savings', `Total from ${MONTHS[state.from - 1]}, against the ${model.year} budget plan.`, legend(lines), chart({ label: 'Cumulative savings', labels, series: lines }))),
    card('What needs attention', `Calculated for ${period()}. Problems come first.`,
      h('div', { class: 'findings' }, found.slice(0, 6)), found.length > 6 && more(`Show ${found.length - 6} more`, h('div', { class: 'findings' }, found.slice(6)))),
    card('Months', `Select a month to see its expenses. Add a note to explain an unusual month.${versus()}`,
        table(['Month', '#Income', '#Expenses', '#Saved', 'Note'], s.months.map((m, i) => {
          const q = p.months?.[i] ?? {}
          const id = `month:${model.year}-${m.month}`
          return h('tr', {},
            h('td', {}, h('button', { class: 'link', onclick: () => { state.from = state.to = m.month; showTransactions({}) } }, MONTHS[m.month - 1]),
              !complete.includes(m.month) && h('span', { class: 'muted' }, ' incomplete')),
            num(euro(m.income), '', trend(m.income, q.income, 'up', true)), num(euro(m.expense), '', trend(m.expense, q.expense, 'down', true)), num(euro(m.net), m.net < 0 ? 'over' : '', trend(m.net, q.net, 'up', true)),
            h('td', {}, noteText(id), noteButton(id, `${MONTHS[m.month - 1]} ${model.year}`)))
        }), h('tr', {}, h('td', {}, 'Total'), num(euro(s.income), '', trend(s.income, p.income, 'up', true)), num(euro(s.expense), '', trend(s.expense, p.expense, 'down', true)), num(euro(s.net), '', trend(s.net, p.net, 'up', true)), h('td')))),
  ]
}

function compare() {
  const { model, previous, complete } = state
  if (!previous) return h('p', { class: 'empty' }, 'There is no data for the year before. Set SHEET_ID_PREVIOUS in .env, then sync.')
  const result = A.comparison(model, previous, view())
  const { now, before: old, cats, findings, caveats } = result
  const [y0, y1] = [previous.year, model.year]
  const labels = labelsOf(now.months)
  const pair = (f) => [
    { name: String(y0), color: 'var(--previous)', values: old.months.map(f) },
    { name: String(y1), color: 'var(--expense)', values: now.months.map(f) }]
  const running = (s, f) => { let t = 0; return s.months.map((m) => (t += f(m))) }
  const saved = [
    { name: String(y0), color: 'var(--previous)', type: 'line', values: running(old, (m) => m.net) },
    { name: String(y1), color: 'var(--income)', type: 'line', area: true, values: running(now, (m) => m.net) }]
  const pairOf = [{ name: String(y0), color: 'var(--previous)' }, { name: String(y1), color: 'var(--expense)' }]
  const income = pair((m) => m.income)
  income[1].color = 'var(--income)'
  const expense = pair((m) => m.expense)
  const pct = (a, b, good) => h('td', { class: 'num' }, trend(a, b, good, true, null) ?? '–')
  const open = now.months.filter((m) => !complete.includes(m.month)).map((m) => MONTHS[m.month - 1])
  const notes = [...(open.length ? [`${open.join(', ')} ${y1} is incomplete. Select "Complete months" for a fair comparison.`] : []), ...caveats]
  const monthCells = (n, b, good) => [num(euro(b)), num(euro(n)), pct(n, b, good)]
  const versusOld = (n) => `${y0}: ${euro(n)}`
  const used = (s) => (s.budget ? s.expense / s.budget : 0)
  return [
    h('div', { class: 'kpis' },
      kpi('Income', euro(now.income), versusOld(old.income), '', false, trend(now.income, old.income, 'up', false, null)),
      kpi('Expenses', euro(now.expense), versusOld(old.expense), '', false, trend(now.expense, old.expense, 'down', false, null)),
      kpi('Saved', euro(now.net), versusOld(old.net), '', false, trend(now.net, old.net, 'up', false, null)),
      kpi('Savings rate', percent(now.rate), `${y0}: ${percent(old.rate)}`, '', false, h('span', { class: `trend ${now.rate < old.rate ? 'bad' : 'good'}` }, `${now.rate < old.rate ? '▼ −' : '▲ +'}${Math.abs((now.rate - old.rate) * 100).toFixed(1)} points`)),
      kpi('Median month', euro(now.median), versusOld(old.median), '', false, trend(now.median, old.median, 'down', false, null)),
      kpi('Fixed costs', euro(now.fixed), versusOld(old.fixed), '', false, trend(now.fixed, old.fixed, 'down', false, null)),
      kpi('Variable costs', euro(now.expense - now.fixed), versusOld(old.expense - old.fixed), '', false, trend(now.expense - now.fixed, old.expense - old.fixed, 'down', false, null)),
      kpi('Budget used', percent(used(now)), `${y0}: ${percent(used(old))} of ${euro(old.budget)}`, '', false, trend(used(now), used(old) || undefined, 'down', false, null))),
    h('div', { class: 'grid2' },
      card(`From ${euro(old.net)} to ${euro(now.net)} saved`, 'Each step raises or lowers the savings. Select a category to open it.',
        waterfall({ label: `Why savings changed from ${y0} to ${y1}`, steps: A.savingsSteps(result, [y0, y1]), onpick: openCategory })),
      card('Change by category', 'Largest increase first. The value on the right is the difference.', legend(pairOf),
        dumbbell({ label: `Expenses per category, ${y0} and ${y1}`, pair: pairOf, rows: cats.map((c) => ({ name: c.name, a: c.before, b: c.now })), onpick: openCategory }))),
    h('div', { class: 'grid2' },
      card('Expenses per month', `${period()}, ${y0} and ${y1}. ${PEOPLE[state.person]}.`, legend(expense), chart({ label: `Expenses per month, ${y0} and ${y1}`, labels, series: expense })),
      card('Income per month', `${period()}, ${y0} and ${y1}. ${PEOPLE[state.person]}.`, legend(income), chart({ label: `Income per month, ${y0} and ${y1}`, labels, series: income }))),
    h('div', { class: 'grid2' },
      card('Cumulative savings', `Total from ${MONTHS[state.from - 1]} in each year.`, legend(saved), chart({ label: `Cumulative savings, ${y0} and ${y1}`, labels, series: saved })),
      notes.length > 0 && card('Limits of this comparison', 'Read these before you draw a conclusion.', h('ul', { style: 'margin:0;padding-left:18px' }, notes.map((n) => h('li', {}, n))))),
    card('What changed', `Same months of both years, ${period()}.`, h('div', { class: 'findings' }, findings.map((x) => finding({ ...x, id: `insight:yoy-${x.id}` }, h('p', {}, noteButton(`insight:yoy-${x.id}`, x.title)))))),
    decide.habitsCard(),
    h('div', {},
      card('Categories', 'Largest increase first. "Share" is the part of all expenses. "n/a" means that there is no amount to compare with.',
        table(['Category', `#${y0}`, `#${y1}`, '#Change', '#Change %', `#Share ${y0}`, `#Share ${y1}`, `#Purchases ${y0}`, `#Purchases ${y1}`], cats.map((c) => h('tr', {},
          h('td', {}, h('button', { class: 'link', onclick: () => openCategory(c.name) }, c.name)),
          num(euro(c.before)), num(euro(c.now)), num(signed(c.diff)), pct(c.now, c.before, 'down'),
          num(percent(old.expense ? c.before / old.expense : 0)), num(percent(now.expense ? c.now / now.expense : 0)), num(c.countBefore), num(c.countNow))),
        h('tr', {}, h('td', {}, 'Total'), num(euro(old.expense)), num(euro(now.expense)), num(signed(now.expense - old.expense)), pct(now.expense, old.expense, 'down'), num('100%'), num('100%'), num(sum(cats, (c) => c.countBefore)), num(sum(cats, (c) => c.countNow))))),
      card('Months', 'Income, expenses and savings of both years.',
        table(['Month', `#Income ${y0}`, `#Income ${y1}`, '#%', `#Expenses ${y0}`, `#Expenses ${y1}`, '#%', `#Saved ${y0}`, `#Saved ${y1}`, '#%'],
          now.months.map((m, i) => h('tr', {}, h('td', {}, MONTHS[m.month - 1]),
            monthCells(m.income, old.months[i].income, 'up'), monthCells(m.expense, old.months[i].expense, 'down'), monthCells(m.net, old.months[i].net, 'up'))),
          h('tr', {}, h('td', {}, 'Total'), monthCells(now.income, old.income, 'up'), monthCells(now.expense, old.expense, 'down'), monthCells(now.net, old.net, 'up'))))),
  ]
}

function budget() {
  const { model } = state
  const cats = A.categories(model, view()).filter((c) => c.total || c.budget).sort((a, b) => a.left - b.left)
  const old = lastCategories()
  const p = lastYear()
  const used = (c) => (c.budget ? percent(c.total / c.budget) : '–')
  const meter = (c) => {
    const max = Math.max(c.total, c.budget) || 1
    return h('div', { class: 'meter', role: 'img', 'aria-label': `${used(c)} of budget used` },
      h('i', { style: `width:${(100 * c.total) / max}%;background:var(--${c.total > c.budget ? 'bad' : 'accent'})` }),
      c.budget > 0 && h('b', { style: `left:calc(${(100 * c.budget) / max}% - 2px)` }))
  }
  const s = A.summary(model, view())
  let spent = 0
  const pace = [
    { name: 'Spent', color: 'var(--expense)', type: 'line', area: true, values: s.months.map((m) => (spent += m.expense)) },
    { name: 'Budget', dash: true, type: 'line', values: s.months.map((_, i) => (s.budget / s.months.length) * (i + 1)) }]
  return [
    h('div', { class: 'kpis' },
      kpi('Budget for the period', euro(s.budget), `${euro(s.budget / s.months.length)} per month`, '', false, trend(s.budget, p.budget)),
      kpi('Spent', euro(s.expense), percent(s.expense / s.budget) + ' of budget', s.expense > s.budget ? 'bad' : 'good', false, trend(s.expense, p.expense, 'down')),
      kpi('Budget left this year', euro(s.budget / s.months.length * 12 - A.summary(model, { from: 1, to: 12, person: state.person }).expense), 'Yearly budget minus all expenses so far'),
      kpi('Categories over budget', cats.filter((c) => c.total > c.budget).length, `of ${cats.length}`)),
    decide.tracking(),
    card('Spending against budget', `Total from ${MONTHS[state.from - 1]}. The space between the lines is the amount over or under budget.`, legend(pace), chart({ label: 'Cumulative expenses and budget', labels: labelsOf(s.months), series: pace })),
    h('div', {},
      card('Budget by category', `${period()}. The vertical mark is the budget. Largest overrun first.${state.person === 'all' ? '' : ` ${PEOPLE[state.person]} carries ${Math.round(A.SHARE[state.person] * 100)}% of each budget, as in the sheet.`}${versus()}`,
        table(['Category', '#Spent', '#Budget', '#Left', '#Used', 'Spent against budget'], cats.map((c) => h('tr', {},
          h('td', {}, h('button', { class: 'link', onclick: () => showTransactions({ category: c.name }) }, c.name)),
          num(euro(c.total), '', trend(c.total, before(old, c.name), 'down', true)), num(euro(c.budget), '', trend(c.budget, state.previous ? old.get(c.name)?.budget ?? 0 : undefined, '', true)), num(euro(c.left), c.left < 0 ? 'over' : ''), num(used(c)), h('td', {}, meter(c)))),
        h('tr', {}, h('td', {}, 'Total'), num(euro(s.expense), '', trend(s.expense, p.expense, 'down', true)), num(euro(s.budget), '', trend(s.budget, p.budget, '', true)), num(euro(s.budget - s.expense)), num(percent(s.expense / s.budget)), h('td')))),
      card(`${model.year} budget lines`, 'The lines of the budget tab and the expense category that each one feeds. A line without a category is "Unassigned" and counts in the total only.',
        table(['Line', 'Category', '#Per year', '#Per month'], model.budget.lines.map((l) => h('tr', {}, h('td', {}, l.label), h('td', {}, l.category), num(euro(l.yearly)), num(euro(l.yearly / 12)))))))]
}

function categoriesView() {
  const { model } = state
  const s = A.summary(model, view())
  const cats = A.categories(model, view()).filter((c) => c.total)
  if (!cats.length) return h('p', { class: 'empty' }, 'No expenses in this period.')
  const months = A.monthly(model, view())
  const old = lastCategories()
  const p = lastYear()
  const picked = cats.find((c) => c.name === state.category)
  const shown = picked ?? {
    name: 'All expenses', total: s.expense, average: s.average, median: s.median, byMonth: months.map((m) => m.expense),
    yearly: (s.budget / months.length) * 12, count: sum(cats, (c) => c.count),
  }
  const oldByMonth = picked ? old.get(picked.name)?.byMonth : p.months?.map((m) => m.expense)
  // Select the same category again to go back to all expenses.
  const toggle = (name) => { state.category = picked?.name === name ? '' : name; render('change') }
  const cell = (c, v, i) => {
    const max = Math.max(...c.byMonth)
    return h('td', { class: 'cell' }, h('button', {
      style: `background:color-mix(in srgb, var(--heat) ${max ? Math.round((Math.max(v, 0) / max) * 45) : 0}%, transparent)`,
      'aria-label': `${c.name}, ${MONTHS[state.from - 1 + i]}: ${euro(v)}`,
      onclick: () => { state.from = state.to = state.from + i; showTransactions({ category: c.name }) },
    }, v ? euro(v) : '–', trend(v, state.previous ? old.get(c.name)?.byMonth[i] ?? 0 : undefined, 'down', true)))
  }
  const top = model.transactions.filter((t) => (!picked || t.category === picked.name) && t.month >= state.from && t.month <= state.to)
    .sort((a, b) => A.valueOf(b, state.person) - A.valueOf(a, state.person)).slice(0, 6)
  const series = [oldByMonth && { name: `${shown.name} ${state.previous.year}`, color: 'var(--previous)', values: oldByMonth },
    { name: `${shown.name} ${model.year}`, color: 'var(--expense)', values: shown.byMonth }].filter(Boolean)
  const perMonth = () => card(`${shown.name} per month`, `Average ${euro(shown.average)}, median ${euro(shown.median)}.${shown.yearly ? ` Dashed line: monthly budget ${euro(shown.yearly / 12)}.` : ''}`,
    series.length > 1 && legend(series),
    chart({ label: `${shown.name} per month`, labels: labelsOf(months), series, reference: shown.yearly ? { name: 'Monthly budget', value: shown.yearly / 12 } : undefined }))
  const perDay = () => {
    const { values, hidden } = A.byDay(model, { month: state.from, person: state.person, category: picked?.name })
    const title = `${shown.name} per day, ${period()} ${model.year}`
    return card(title, `${euro(shown.total)} in total. Expenses on ${values.filter(Boolean).length} of ${values.length} days.${hidden ? ` ${hidden} expense(s) have no date in this month and are not shown.` : ''}`,
      chart({ label: title, labels: values.map((_, i) => `${i + 1} ${period()}`), axis: values.map((_, i) => (i === 0 || (i + 1) % 5 === 0 ? i + 1 : '')), series: [{ name: shown.name, color: 'var(--expense)', values }] }))
  }
  return [
    h('div', { class: 'grid2' },
      card('All categories', `${euro(s.expense)} in ${period()}. Select one to see its ${state.from === state.to ? 'days' : 'months'}. Select it again to see all expenses.`,
        h('ul', { class: 'rank' }, cats.map((c, i) => h('li', {}, h('button', { id: `rank-${i}`, 'aria-pressed': String(c === picked), onclick: () => toggle(c.name) },
          h('span', {}, c.name), h('b', {}, euro(c.total)), trend(c.total, before(old, c.name), 'down', true) ?? h('span'), h('i', { style: `--v:${(100 * Math.max(0, c.total)) / cats[0].total}` })))))),
      h('div', {},
        state.from === state.to ? perDay() : perMonth(),
        card(picked ? `Largest ${picked.name} expenses` : 'Largest expenses', `${shown.count} expense(s), ${euro(shown.total)} in total.`,
          table(['Date', 'Expense', '#Amount'], top.map((t) => h('tr', {}, h('td', { style: 'white-space:nowrap' }, t.date ?? MONTHS[t.month - 1]), h('td', {}, t.name), num(cents(A.valueOf(t, state.person)))))),
          h('p', {}, h('button', { class: 'link', onclick: () => showTransactions({ category: picked?.name ?? '' }) }, `Show all ${shown.count}`))))),
    card('Categories by month', 'A stronger colour is a more expensive month within its category. Select a category for its chart, or a cell for its expenses.' + versus(),
      h('div', { class: 'scroll heat' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Category'), labelsOf(months).map((m) => h('th', { class: 'num' }, m)), ['Total', 'Average', 'Median'].map((x) => h('th', { class: 'num' }, x)))),
        h('tbody', {}, cats.map((c) => h('tr', { class: c === picked ? 'selected' : '' },
          h('th', { scope: 'row' }, h('button', { class: 'link', 'aria-pressed': String(c === picked), onclick: () => { toggle(c.name); scrollTo({ top: 0, behavior: 'smooth' }) } }, c.name)),
          c.byMonth.map((v, i) => cell(c, v, i)), num(euro(c.total), '', trend(c.total, before(old, c.name), 'down', true)), num(euro(c.average), '', trend(c.average, state.previous ? old.get(c.name)?.average ?? 0 : undefined, 'down', true)), num(euro(c.median), '', trend(c.median, state.previous ? old.get(c.name)?.median ?? 0 : undefined, 'down', true))))),
        h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), months.map((m, i) => num(euro(m.expense), '', trend(m.expense, p.months?.[i].expense, 'down', true))), num(euro(s.expense), '', trend(s.expense, p.expense, 'down', true)), num(euro(s.average), '', trend(s.average, p.average, 'down', true)), num(euro(s.median), '', trend(s.median, p.median, 'down', true))))))),
  ]
}

function transactions() {
  const { model, tx } = state
  const inPeriod = model.transactions.filter((t) => t.month >= state.from && t.month <= state.to)
  const options = (list, all) => [h('option', { value: '' }, all), ...list.map((x) => h('option', { value: x }, x))]
  const unique = (f) => [...new Set(model.transactions.flatMap(f))].filter(Boolean).sort()
  const body = h('div')
  const select = (key, label, list) => {
    const el = h('select', { id: `f-${key}`, onchange: () => { tx[key] = el.value; draw() } }, options(list, 'All'))
    el.value = list.includes(tx[key]) ? tx[key] : (tx[key] = '')
    return h('div', {}, h('label', { for: `f-${key}` }, label), el)
  }
  const search = h('input', { id: 'f-search', type: 'search', placeholder: 'Name or note', oninput: () => { tx.search = search.value; draw() } })
  search.value = tx.search
  const keys = {
    date: (t) => t.date ?? `${model.year}-${String(t.month).padStart(2, '0')}-99`, name: (t) => t.name.toLowerCase(), category: (t) => t.category,
    paidBy: (t) => t.paidBy, paidFor: (t) => t.paidFor, amount: (t) => A.valueOf(t, state.person),
  }
  const head = (key, label, cls = '') => h('th', { class: cls, 'aria-sort': tx.sort === key ? (tx.dir > 0 ? 'ascending' : 'descending') : null },
    h('button', { class: 'link', onclick: () => { tx.dir = tx.sort === key ? -tx.dir : key === 'amount' ? -1 : 1; tx.sort = key; draw() } }, label, tx.sort === key ? (tx.dir > 0 ? ' ↑' : ' ↓') : ''))
  function draw() {
    const q = tx.search.toLowerCase()
    const key = keys[tx.sort]
    const matches = (t) => {
      const n = noteOf(t.id)
      return (state.person === 'all' || A.valueOf(t, state.person)) && (!tx.day || t.date === tx.day) && (!tx.category || t.category === tx.category) && (!tx.payer || t.paidBy === tx.payer) &&
        (!tx.label || n.labels.includes(tx.label)) && (!q || `${t.name} ${n.note}`.toLowerCase().includes(q))
    }
    const list = inPeriod.filter(matches).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) * tx.dir)
    const total = sum(list, (t) => A.valueOf(t, state.person))
    const allMarked = list.every((t) => A.isExceptional(noteOf(t.id)))
    // Last year has no labels and few payers, so these two filters cannot be compared.
    const old = state.previous && !tx.payer && !tx.label && !tx.day
      ? sum(state.previous.transactions.filter((t) => t.month >= state.from && t.month <= state.to && matches(t)), (t) => A.valueOf(t, state.person)) : undefined
    body.replaceChildren(card(`${list.length} expense(s), ${cents(total)}`,
      `${tx.day ? `Only ${tx.day}` : period()}. ${state.person === 'all' ? 'Full amounts.' : `Amounts are the share of ${PEOPLE[state.person]}.`} Average ${cents(list.length ? total / list.length : 0)}.`,
      h('p', {}, trend(total, old, 'down'), tx.day && h('button', { class: 'link', onclick: () => { tx.day = ''; draw() } }, 'Show all days')),
      // Only for a search, so one click cannot mark the full year.
      q && list.length > 0 && h('p', {}, h('button', { id: 'exceptional-all', class: 'btn', onclick: () => markExceptional(list, !allMarked) }, allMarked ? `Remove the exceptional mark from all ${list.length}` : `Mark all ${list.length} as exceptional`)),
      list.length ? h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, head('date', 'Date'), head('name', 'Expense'), head('category', 'Category'), head('paidBy', 'Paid by'), head('paidFor', 'Paid for'), head('amount', 'Amount', 'num'), h('th', {}, 'Labels and note'))),
        h('tbody', {}, list.map((t) => h('tr', {},
          h('td', { style: 'white-space:nowrap' }, t.date ?? h('span', { class: 'muted' }, `${MONTHS[t.month - 1]}, no date`)), h('td', {}, t.name), h('td', {}, t.category), h('td', {}, t.paidBy), h('td', {}, t.paidFor),
          num(cents(A.valueOf(t, state.person))),
          h('td', {}, noteOf(t.id).labels.map((l) => h('span', { class: 'tag' }, l)), noteText(t.id), noteButton(t.id, `${t.name}, ${cents(t.amount)}`, true), ' ', exceptionalButton(t))))))) : h('p', { class: 'empty' }, 'No expense matches these filters.')))
  }
  draw()
  const days = A.daily(model, view())
  const undated = inPeriod.filter((t) => !t.date).length
  return [card('Spending by day', `A stronger colour is a more expensive day. Select a day to see its expenses.${undated ? ` ${undated} expense(s) have no date and are not shown.` : ''}`,
    calendar({ label: `Spending by day, ${period()} ${model.year}. The table has the same data.`, days, year: model.year, from: state.from, to: state.to, onpick: (day) => { tx.day = day; draw(); body.scrollIntoView({ behavior: 'smooth' }) } })),
  h('div', { class: 'filters', style: 'margin-bottom:24px' },
    h('div', {}, h('label', { for: 'f-search' }, 'Search'), search),
    select('category', 'Category', unique((t) => t.category)), select('payer', 'Paid by', unique((t) => t.paidBy)),
    select('label', 'Label', unique((t) => noteOf(t.id).labels))), body]
}

function recurringView() {
  const list = A.recurring(state.model)
  const last = Math.max(...state.complete, 1)
  const active = list.filter((r) => r.lastMonth >= last)
  return [
    h('div', { class: 'kpis' },
      kpi('Active recurring payments', active.length, 'Full household amounts, full year'),
      kpi('Cost per month', euro(sum(active, (r) => r.amount)), 'At the latest price'),
      kpi('Cost per year', euro(sum(active, (r) => r.yearly)), '12 payments at the latest price')),
    card('Recurring payments', 'Found automatically: one payment per month, 3 or more months, a steady amount. Variable bills are not in this list.' + (state.previous ? ` The small figures show the change and the last price in ${state.previous.year}.` : ''),
      table(['Payment', 'Category', 'Paid by', '#Latest', '#Change', 'Months paid', '#Paid so far', '#Per year', 'Status'], list.map((r) => h('tr', {},
        h('td', {}, r.name), h('td', {}, r.category), h('td', {}, r.paidBy), num(cents(r.amount), '', state.previous && trend(r.amount, A.previousPrice(r, state.previous) ?? undefined, 'down', true, cents)),
        num(r.amount === r.first ? '–' : `${r.amount > r.first ? '▲' : '▼'} ${cents(Math.abs(r.amount - r.first))}`), h('td', {}, h('span', { class: 'dots', role: 'img', 'aria-label': `${r.count} payments: ${r.months.map((m) => MONTHS[m - 1]).join(', ')}` }, MONTHS.map((m, i) => h('i', { title: m, class: r.months.includes(i + 1) ? 'on' : '' })))), num(euro(r.total)), num(euro(r.yearly)),
        h('td', {}, r.lastMonth >= last ? 'Active' : `Last seen in ${MONTHS[r.lastMonth - 1]}`))))),
    decide.contracts(),
  ]
}

function settlementView() {
  const rows = A.settlement(state.model, state.to)
  const last = rows.at(-1)
  const old = (person) => lastYear({ from: 1, to: state.to, person }).expense
  const [shareF, shareC] = [sum(rows, (r) => r.personAShare), sum(rows, (r) => r.personBShare)]
  const series = [{ name: 'Balance', color: 'var(--personA)', values: rows.map((r) => r.balance) }]
  const shares = [
    { name: PEOPLE.personA, color: 'var(--personA)', values: rows.map((r) => r.personAShare) },
    { name: PEOPLE.personB, color: 'var(--personB)', values: rows.map((r) => r.personBShare) }]
  return [
    h('div', { class: 'kpis' },
      kpi(`Balance, end of ${MONTHS[state.to - 1]}`, A.settlementText(last.balance), 'Starts at zero in January', '', true),
      kpi(`${PEOPLE.personA} paid`, euro(sum(rows, (r) => r.personAPaid)), 'Before the split'),
      kpi(`${PEOPLE.personA} share`, euro(shareF), `${percent(shareF / (shareF + shareC))} of all costs`, '', false, trend(shareF, old('personA'), 'down')),
      kpi(`${PEOPLE.personB} paid`, euro(sum(rows, (r) => r.personBPaid)), 'Before the split'),
      kpi(`${PEOPLE.personB} share`, euro(shareC), `${percent(shareC / (shareF + shareC))} of all costs`, '', false, trend(shareC, old('personB'), 'down'))),
    h('div', { class: 'grid2' },
      card('Running balance', `Above zero: ${PEOPLE.personB} owes ${PEOPLE.personA}. Below zero: ${PEOPLE.personA} owes ${PEOPLE.personB}.`, chart({ label: 'Running balance', labels: labelsOf(rows), series })),
      card('Cost share per person', 'What each person consumed, not what each person paid.', legend(shares), chart({ label: 'Share per person', labels: labelsOf(rows), series: shares }))),
    card('Settlement by month', 'Always the full household, from January to the last selected month. Repayments outside the sheet are not included.',
      table(['Month', `#${PEOPLE.personA} paid`, `#${PEOPLE.personA} share`, `#${PEOPLE.personB} paid`, `#${PEOPLE.personB} share`, '#Change', '#Balance'], rows.map((r) => h('tr', {},
        h('td', {}, MONTHS[r.month - 1]), num(cents(r.personAPaid)), num(cents(r.personAShare)), num(cents(r.personBPaid)), num(cents(r.personBShare)), num(cents(r.change)), num(cents(r.balance)))))),
  ]
}

function plan() {
  const { model, previous, complete, person } = state
  const result = A.planning(A.repeatable(model, state.notes), previous, complete, person, state.planning.contracts)
  if (!result) return h('p', { class: 'empty' }, 'The budget tab has no plan for next year yet.')
  const { cats, pace, budget, newCosts, incomeNow, incomePlan, planned, unchanged, steps, findings } = result
  const next = model.nextBudget
  const [first, last] = [complete[0], complete.at(-1)]
  const exceptional = model.transactions.filter((t) => A.isExceptional(noteOf(t.id)) && A.valueOf(t, person)).sort((a, b) => A.valueOf(b, person) - A.valueOf(a, person))
  // The pace turns the complete months into a full year, so each expense in them counts for more than its amount.
  const lower = sum(exceptional.filter((t) => t.month >= first && t.month <= last), (t) => A.valueOf(t, person)) * 12 / (last - first + 1)
  const findExpenses = () => { Object.assign(state, { from: first, to: last }); showTransactions({ sort: 'amount', dir: -1 }) }
  const gapPercent = (a, b) => { const c = A.change(a, b); return c === null ? '–' : `${c > 0 ? '+' : ''}${percent(c)}` }
  const share = A.SHARE[person]
  const budgetNow = sum(model.budget.lines, (l) => l.yearly) * share
  const planPair = [{ name: `${model.year} pace`, color: 'var(--expense)' }, { name: `${next.year} budget`, color: 'var(--income)' }]
  const total = (f) => sum(cats, f)
  const reading = (c) => {
    if (c.name === 'Unassigned') return next.lines.filter((l) => l.category === 'Unassigned').map((l) => `${l.label} ${euro(l.yearly * share)}, a new cost`).join(', ')
    const history = c.before ? (c.next < Math.min(c.before, c.pace) ? ' Below both years.' : c.next > Math.max(c.before, c.pace) ? ' Above both years.' : ' Between your two years.') : ''
    return `${c.gap < 0 ? `Save ${euro(-c.gap / 12)} per month to fit.` : 'Fits the current pace.'}${history}`
  }
  return [
    h('div', { class: 'kpis' },
      kpi(`${next.year} total budget`, euro(budget + newCosts), `${model.year} budget: ${euro(budgetNow)}, ${gapPercent(budget + newCosts, budgetNow)}`),
      kpi('Budget for current categories', euro(budget), `${newCosts ? `Without ${euro(newCosts)} of new costs. ` : ''}${model.year} pace: ${euro(pace)}, ${gapPercent(budget, pace)}`, budget < pace ? 'bad' : 'good'),
      person === 'all' && kpi(`${next.year} income plan`, euro(incomePlan), `${model.year} sheet: ${euro(incomeNow)}, ${gapPercent(incomePlan, incomeNow)}`),
      kpi(person === 'all' ? `${next.year} savings plan` : 'Savings if you keep the budget', euro(planned), `If nothing changes: ${euro(unchanged)}`, unchanged < planned ? 'bad' : 'good')),
    card('From the plan to real life', `What is left of the savings plan if income and habits stay as in ${model.year}. Each step is a decision to make. Select a category to open it.`,
      waterfall({ label: `Savings plan for ${next.year} and the effect of each unchanged habit`, steps, onpick: openCategory })),
    card(`What to decide before ${next.year}`, 'Problems come first. Add a note to record a decision.',
      h('div', { class: 'findings' }, findings.map((x) => finding({ ...x, id: `insight:plan-${x.id}` },
        h('p', {}, x.link && h('a', { class: 'link', href: `#${x.link}` }, 'Open details'), noteButton(`insight:plan-${x.id}`, x.title)))))),
    card('Exceptional expenses', `Expenses that will probably not return. ${exceptional.length ? `Without them, the ${model.year} pace is ${euro(lower)} per year lower.` : 'Mark them, and the pace leaves them out.'} The figures of ${model.year} do not change.`,
      exceptional.length > 0 && table(['Date', 'Expense', 'Category', '#Amount', 'Mark'], exceptional.map((t) => h('tr', {},
        h('td', { style: 'white-space:nowrap' }, t.date ?? MONTHS[t.month - 1]), h('td', {}, t.name), h('td', {}, t.category), num(cents(A.valueOf(t, person))), h('td', {}, exceptionalButton(t)))),
      h('tr', {}, h('td', {}, 'Total'), h('td'), h('td'), num(cents(sum(exceptional, (t) => A.valueOf(t, person)))), h('td'))),
      h('p', {}, h('button', { class: 'btn', onclick: findExpenses }, 'Find expenses to mark'))),
    card('Where the plan needs a change', `The number on the right is the ${next.year} budget minus the ${model.year} pace. A negative number means that you must spend less.`, legend(planPair),
      dumbbell({ label: `${model.year} pace and ${next.year} budget per category`, pair: planPair, rows: cats.filter((c) => c.name !== 'Unassigned').map((c) => ({ name: c.name, a: c.pace, b: c.next })), onpick: openCategory })),
    card(`${next.year} budget against ${previous ? 'two years of spending' : `${model.year} pace`}`, `Pace: average of the complete months (${MONTHS[complete[0] - 1]}–${MONTHS[complete.at(-1) - 1]}) × 12, without exceptional expenses.${previous ? ` ${previous.year} is the full year.` : ''} "Recurring" is the yearly cost of the active recurring payments.`,
      table(['Category', previous && `#${previous.year}`, `#${model.year} pace`, '#Recurring', `#${next.year} budget`, '#Gap', '#Gap %', 'Reading'].filter(Boolean), cats.map((c) => h('tr', {},
        h('td', {}, c.name === 'Unassigned' ? 'New costs' : h('button', { class: 'link', onclick: () => openCategory(c.name) }, c.name)),
        previous && num(c.before ? euro(c.before) : '–'), num(euro(c.pace)), num(c.committed ? euro(c.committed) : '–', c.committed > c.next ? 'over' : ''), num(euro(c.next)),
        num(euro(c.gap), c.gap < 0 ? 'over' : ''), num(gapPercent(c.next, c.pace), c.gap < 0 ? 'over' : ''), h('td', { class: 'muted' }, reading(c)))),
      h('tr', {}, h('td', {}, 'Total'), previous && num(euro(total((c) => c.before))), num(euro(total((c) => c.pace))), num(euro(total((c) => c.committed))), num(euro(total((c) => c.next))), num(euro(total((c) => c.gap))), num(gapPercent(total((c) => c.next), total((c) => c.pace))), h('td')))),
  ]
}

function playgroundPage() {
  const { model, previous, complete } = state
  const data = A.playground(A.repeatable(model, state.notes), previous, complete, state.planning.contracts)
  return data ? [playgroundView(data, model.nextBudget.year, Boolean(previous), seg), ...decide.plans()] : h('p', { class: 'empty' }, 'The budget tab has no plan for next year yet.')
}

function checksView() {
  const { model } = state
  const list = A.checks(model).sort((a, b) => noteOf(a.id).dismissed - noteOf(b.id).dismissed)
  const rec = A.reconcile(model)
  const offMonths = rec.months.filter((m) => Math.abs(m.diff) > 0.02)
  const offBudget = rec.budgetLeft.filter((b) => Math.abs(b.diff) > 1)
  const old = state.previous && A.reconcile(state.previous).months.filter((m) => Math.abs(m.diff) > 0.02)
  const ids = new Set(model.transactions.map((t) => t.id))
  const lost = Object.entries(state.notes).filter(([id, n]) => /^[0-9a-f]{16}$/.test(id) && !ids.has(id) && (n.note || n.labels.length))
  return h('div', {},
    card('Reconciliation with the sheet', 'Figures here against the figures in the sheet\'s Dashboard tab.',
      finding({ id: 'rec-m', severity: offMonths.length ? 'bad' : 'good', title: offMonths.length ? `${offMonths.length} month total(s) differ` : 'All month totals match', text: offMonths.map((m) => `${MONTHS[m.month - 1]}: sheet ${cents(m.sheet)}, here ${cents(m.app)}`).join('. ') || `${model.transactions.length} rows, ${cents(sum(model.transactions, (t) => t.amount))}.` }),
      old && finding({ id: 'rec-p', severity: old.length ? 'bad' : 'good', title: old.length ? `${old.length} month total(s) of ${state.previous.year} differ` : `All ${state.previous.year} month totals match`, text: `${state.previous.transactions.length} rows, ${cents(sum(state.previous.transactions, (t) => t.amount))}.` }),
      offBudget.map((b) => finding({ id: `rec-${b.name}`, severity: 'bad', title: `"Budget Left" for ${b.name} is wrong in the sheet`, text: `The sheet shows ${euro(b.sheet)}. Yearly budget minus expenses is ${euro(b.app)}. Check the cell formula: it can point to another category.` }))),
    card('Data quality', 'These rows can distort the figures. Correct them in the sheet, then sync. Mark a finding as correct to move it to the end.',
      list.length ? list.map((c) => {
        const { dismissed } = noteOf(c.id)
        return finding({ ...c, severity: dismissed ? 'good' : c.severity },
          h('details', {}, h('summary', { class: 'muted' }, `Show ${c.rows.length} row(s)`),
            table(['Cell', 'Date', 'Expense', 'Category', '#Amount'], c.rows.map((t) => h('tr', {}, h('td', {}, `${MONTHS[t.month - 1]}!A${t.row}`), h('td', {}, t.date ?? '–'), h('td', {}, t.name), h('td', {}, t.category), num(cents(t.amount)))))),
          h('p', {}, h('button', { class: 'link', onclick: () => saveNote(c.id, { dismissed: !dismissed }).catch(alertError) }, dismissed ? 'Marked as correct. Undo' : 'Mark as correct')))
      }) : h('p', { class: 'empty' }, 'No problems found.')),
    lost.length > 0 && card('Notes without an expense', 'The expense changed in the sheet after you wrote the note.',
      lost.map(([id, n]) => h('p', {}, n.labels.map((l) => h('span', { class: 'tag' }, l)), ` ${n.note} `, h('button', { class: 'link', onclick: () => saveNote(id, { note: '', labels: [] }).catch(alertError) }, 'Delete')))))
}

function alertError(error) {
  state.message = `Not saved. ${error.message}`
  render()
}

// --- Page -----------------------------------------------------------------------

const decide = planner(state, { card, kpi, num, table, finding, ICON, openCategory, showTransactions, seg: (...args) => seg(...args), save: savePlanning, redraw: (cause) => render(cause) })

// `scope` says which filters change the view, so the page never shows a control without effect.
const VIEWS = {
  overview: { title: 'Overview', lead: 'Where the money comes from and where it goes.', draw: overview, scope: ['period', 'person'] },
  categories: { group: 'Understand', title: 'Categories', lead: 'What you spend on, and in which months.', draw: categoriesView, scope: ['period', 'person'] },
  compare: { title: 'Year over year', lead: 'What changed since last year, and why.', draw: compare, scope: ['period', 'person'] },
  transactions: { title: 'Transactions', lead: 'Every expense, by day. Find it, label it, explain it.', draw: transactions, scope: ['period', 'person'] },
  budget: { group: 'Plan', title: 'Budget', lead: 'What you planned against what you spent.', draw: budget, scope: ['period', 'person'] },
  recurring: { title: 'Recurring', lead: 'The payments that return each month.', draw: recurringView, scope: [] },
  plan: { title: 'Next year', lead: 'Does the new budget fit the way you spend now?', draw: plan, scope: ['person'] },
  playground: { title: 'Playground', lead: 'Move income and budgets. See what you save.', draw: playgroundPage, scope: [] },
  cash: { title: 'Cash flow', lead: 'Which months are tight, and how safe you are.', draw: decide.cash, scope: [] },
  settlement: { group: 'Household', title: 'Settlement', lead: 'Who paid, who consumed, and who owes whom.', draw: settlementView, scope: ['period'] },
  tax: { title: 'Tax credit', lead: 'Healthcare costs that can lower your Italian income tax.', draw: decide.tax, scope: [] },
  checks: { title: 'Data checks', lead: 'Rows in the sheet that can distort the figures.', draw: checksView, scope: [] },
}

/** Twelve months as small bars. Select one, drag across several, or hold Shift to extend. */
function monthStrip(set) {
  const months = A.monthly(state.model, { from: 1, to: 12, person: state.person })
  const max = Math.max(...months.map((m) => m.expense), 1)
  const buttons = months.map((m) => h('button', {
    id: `month-${m.month}`, class: state.complete.includes(m.month) ? '' : 'open',
    'aria-label': `${MONTHS[m.month - 1]}: ${euro(m.expense)} expenses${state.complete.includes(m.month) ? '' : ', incomplete'}`,
    title: `${euro(m.expense)}${state.complete.includes(m.month) ? '' : ', incomplete'}. Drag to select more months.`,
    // Pointers use the strip handlers below. A click without a pointer comes from the keyboard.
    onclick: (e) => { if (e.detail === 0) pick(m.month, e.shiftKey ? state.from : m.month) },
  }, h('i', { style: `--v:${(100 * Math.max(0, m.expense)) / max}` }), h('span', {}, MONTHS[m.month - 1])))
  const mark = (a, b) => buttons.forEach((el, i) => {
    const [from, to] = [Math.min(a, b), Math.max(a, b)]
    const on = i + 1 >= from && i + 1 <= to
    el.classList.toggle('on', on)
    el.classList.toggle('first', i + 1 === from)
    el.classList.toggle('last', i + 1 === to)
    el.setAttribute('aria-pressed', String(on))
  })
  const pick = (a, b) => set(Math.min(a, b), Math.max(a, b))
  const at = (e) => { const box = strip.getBoundingClientRect(); return Math.min(12, Math.max(1, Math.ceil((12 * (e.clientX - box.left)) / box.width))) }
  let start = null
  const strip = h('div', {
    class: 'strip', role: 'group', 'aria-label': 'Months. Hold Shift to extend the period.',
    onpointerdown: (e) => { if (e.button) return; start = e.shiftKey ? state.from : at(e); strip.setPointerCapture(e.pointerId); mark(start, at(e)) },
    onpointermove: (e) => { if (start) mark(start, at(e)) },
    onpointerup: (e) => { if (start) pick(start, at(e)); start = null },
    onpointercancel: () => { start = null; mark(state.from, state.to) },
  }, buttons)
  mark(state.from, state.to)
  return strip
}

const seg = (label, items) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, items.map(([text, on, onclick], i) => h('button', { id: `${label}-${i}`, 'aria-pressed': String(on), onclick }, text)))

function filters(scope) {
  if (!scope.length) return null
  const last = state.complete.at(-1) ?? 12
  const presets = [['Complete months', 1, last], ['Last 3', Math.max(1, last - 2), last], ['Full year', 1, 12]]
  const set = (from, to) => { Object.assign(state, { from, to }); render('change') }
  return h('div', { class: 'bar filters' },
    scope.includes('period') && [monthStrip(set), seg('Period', presets.map(([t, a, b]) => [t, state.from === a && state.to === b, () => set(a, b)]))],
    scope.includes('person') && seg('Person', Object.entries(PEOPLE).map(([k, t]) => [t, state.person === k, () => { state.person = k; render('change') }])))
}

/** cause: 'enter' for a new view, 'change' for a filter. Without a cause, nothing moves. */
function render(cause) {
  const { model } = state
  const name = location.hash.slice(1) in VIEWS ? location.hash.slice(1) : 'overview'
  const current = VIEWS[name]
  const focused = document.activeElement?.id
  const due = model ? decide.due().length : 0
  const open = model ? A.checks(model).filter((c) => c.severity !== 'info' && !noteOf(c.id).dismissed).length : 0
  motion.on = Boolean(cause)
  document.title = `${current.title} · Household finances`
  $('year').textContent = model?.title ?? ''
  $('nav').replaceChildren(...Object.entries(VIEWS).flatMap(([k, v]) => [v.group && h('p', {}, v.group),
    h('a', { href: `#${k}`, 'aria-current': k === name ? 'page' : null }, v.title, k === 'checks' && open > 0 && h('span', { class: 'count', 'aria-label': `${open} open` }, open), k === 'recurring' && due > 0 && h('span', { class: 'count', 'aria-label': `${due} due` }, due))].filter(Boolean)))
  const top = h('div', { class: 'top' },
    h('div', {}, h('h1', {}, current.title), h('p', {}, current.lead)),
    h('div', { class: 'sync' },
      h('span', { role: 'status' }, state.demo ? 'Demo with invented data' : model ? `Data from ${new Date(model.syncedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. ` : '', h('span', { class: /failed|Not saved/.test(state.message) ? 'error' : '' }, state.message)),
      state.canSync && h('button', { class: 'btn', disabled: state.busy, onclick: sync }, state.busy ? 'Syncing…' : 'Sync sheet'),
      h('button', { class: 'btn', onclick: () => (new URLSearchParams(location.search).has('demo') ? location.assign(location.pathname) : dataDialog()) }, state.demo ? 'Use my own sheet' : model ? 'Change data' : 'Add data')))
  const content = model ? [filters(current.scope) ?? h('div', { style: 'height:28px' }), current.draw()].flat() : [h('p', { class: 'empty' }, 'No data yet. Select "Add data" to open your sheet.')]
  $('main').classList.toggle('enter', cause === 'enter')
  $('main').replaceChildren(...[top, ...content].filter(Boolean))
  motion.on = false
  // On small screens the navigation scrolls sideways.
  if (cause === 'enter') $('nav').querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' })
  // A redraw replaces the control that has the focus. Give the focus back to it.
  if (focused && $(focused) && cause !== 'enter') $(focused).focus({ preventScroll: true })
}

addEventListener('hashchange', () => { render('enter'); scrollTo(0, 0) })
try {
  accept(await api('/api/data'))
  render('enter')
  // Show the saved data first, then update it. A failed sync keeps the saved data.
  if (state.canSync) sync()
} catch (error) {
  $('main').replaceChildren(h('p', { class: 'empty error' }, `The dashboard cannot load. ${error.message}`))
}
