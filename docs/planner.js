// Views for decisions: plans, tracking, cash flow, safety, habits, tax credit and contract dates.
import * as A from './analytics.js'
import { chart, h, legend } from './charts.js'
import * as D from './decisions.js'
import { currentPlan, openPlan } from './playground.js'

const { MONTHS, PEOPLE, euro, cents, percent, signed, sum } = A
const KINDS = { over: ['bad', 'Over budget'], risk: ['warn', 'At risk'], ok: ['good', 'On track'] }
const newId = () => Date.now().toString(36)

/** `ui` holds the shared pieces of app.js: card, kpi, num, table, seg, finding, and `save(change)` for the planning data. */
export function planner(state, ui) {
  const { card, kpi, num, table, seg, finding } = ui
  const plan = () => state.planning
  const save = (change) => ui.save({ ...plan(), ...change })
  const data = () => A.playground(A.repeatable(state.model, state.notes), state.previous, state.complete, plan().contracts)

  /** An amount field that saves when it changes. An empty field gives null. */
  function amount(id, label, value, write) {
    const input = h('input', { id, inputmode: 'decimal', autocomplete: 'off', placeholder: 'Type an amount', onchange: () => {
      const text = input.value.trim()
      const negative = /^[-−]/.test(text)
      const n = A.parseAmount(text.replace(/^[-−]/, ''))
      input.setCustomValidity(text && n === null ? 'Type an amount, such as 1500.' : '')
      if (!input.reportValidity()) return
      write(text ? (negative ? -n : n) : null)
    } })
    input.value = value ?? ''
    return h('div', {}, h('label', { for: id }, label), input)
  }
  const choice = (id, label, options, value, onchange) => {
    const el = h('select', { id, onchange: () => onchange?.(el.value) }, options.map(([v, text]) => h('option', { value: v }, text)))
    el.value = value
    return h('div', {}, h('label', { for: id }, label), el)
  }

  // --- Plans --------------------------------------------------------------------

  function plans() {
    const base = data()
    if (!base) return []
    const year = state.model.nextBudget.year
    const saved = plan().plans.filter((p) => p.year === year)
    const start = (name, key) => ({ name, year, goal: base.goal, items: base.items.map((i) => ({ ...i, amount: i[key] })) })
    const list = [start(`${year} budget`, 'budget'), start('If nothing changes', 'pace'), ...saved]
    const totals = list.map(D.planTotals)
    const best = Math.max(...totals.map((t) => t.saved), 1)
    const name = h('input', { id: 'plan-name', required: true, maxlength: 40, placeholder: 'For example: Careful year', autocomplete: 'off', oninput: () => name.setCustomValidity('') })
    const form = h('form', { class: 'filters fields', onsubmit: (e) => {
      e.preventDefault()
      const text = name.value.trim()
      if (!text || list.some((p) => p.name.toLowerCase() === text.toLowerCase())) {
        name.setCustomValidity(text ? 'This name exists already. Use another name.' : 'Write a name.')
        return name.reportValidity()
      }
      const id = newId()
      save({ plans: [...plan().plans, { id, name: text, year, savedAt: new Date().toISOString(), ...currentPlan() }], active: plan().active ?? id })
    } }, h('div', {}, h('label', { for: 'plan-name' }, 'Save the figures above as a plan'), name), h('button', { class: 'btn primary' }, 'Save plan'))

    const ids = [...new Map(list.flatMap((p) => p.items).map((i) => [i.id, i])).values()]
    const amountOf = (p, id) => p.items.find((i) => i.id === id)?.amount
    const row = (i) => h('tr', {}, h('td', {}, i.name), list.map((p, n) => {
      const v = amountOf(p, i.id)
      const first = amountOf(list[0], i.id) ?? 0
      return num(v === undefined ? '–' : euro(v), '', n && Math.abs((v ?? 0) - first) >= 0.5 ? h('span', { class: 'trend' }, signed((v ?? 0) - first)) : null)
    }))
    const total = (label, f) => h('tr', { class: 'strong' }, h('td', {}, label), totals.map((t, n) => num(f(t, list[n]))))
    return [card('Saved plans', `Save different versions and compare them. The plan in use guides "Budget" and "Cash flow" in ${year}.`, form,
      h('ul', { class: 'plans' }, list.map((p, n) => h('li', { class: p.id && p.id === plan().active ? 'active' : '' },
        h('div', {}, h('b', {}, p.name), p.id && p.id === plan().active && h('span', { class: 'tag' }, 'In use')),
        h('div', { class: 'meter' }, h('i', { style: `width:${Math.max(0, (100 * totals[n].saved) / best)}%;background:var(--income)` })),
        h('b', { class: totals[n].saved < 0 ? 'bad' : '' }, euro(totals[n].saved)),
        h('div', { class: 'plan-actions' }, p.id && [
          h('button', { class: 'link', onclick: () => { openPlan(p); ui.redraw() }, 'aria-label': `Open ${p.name} in the playground` }, 'Open'),
          h('button', { class: 'link', onclick: () => save({ active: p.id === plan().active ? null : p.id }), 'aria-label': p.id === plan().active ? `Stop using ${p.name}` : `Use ${p.name}` }, p.id === plan().active ? 'Stop using' : 'Use'),
          h('button', { class: 'link', 'aria-label': `Delete ${p.name}`, onclick: () => { if (confirm(`Delete the plan "${p.name}"?`)) save({ plans: plan().plans.filter((x) => x.id !== p.id), active: plan().active === p.id ? null : plan().active }) } }, 'Delete')])))),
      h('details', { class: 'more', open: saved.length > 0 }, h('summary', {}, 'Compare the plans by category'),
        table(['Item', ...list.map((p) => `#${p.name}`)], [...ids.filter((i) => i.income).map(row), total('Total income', (t) => euro(t.income)), ...ids.filter((i) => !i.income).map(row)],
          [total('Total costs', (t) => euro(t.expense)), total('Saved', (t) => euro(t.saved)), total('Savings goal', (_, p) => euro(p.goal ?? 0))])))]
  }

  /** Card for the Budget view: what each category can still spend. */
  function tracking() {
    const { model, complete, person } = state
    const used = D.planOf(plan(), model)
    const rows = D.track(model, used, complete, person)
    const open = 12 - complete.length
    const f = complete.length ? A.forecast(model, complete, person) : null
    const goal = person === 'all' ? used.goal : null
    const future = plan().plans.find((p) => p.id === plan().active && p.year > model.year)
    const count = (s) => rows.filter((r) => r.state === s).length
    return card(`Can you still spend? ${used.name}`, `Full year, all expenses so far. ${open ? `${open} month(s) are open. "Per month" is what is left for each of them.` : 'The year is complete.'} "Expected" puts a typical month in each open month.${future ? ` Your plan "${future.name}" starts when you connect the ${future.year} sheet.` : ''}`,
      h('div', { class: 'kpis' },
        f && kpi('Expected savings', euro(f.net), goal ? `Goal: ${euro(goal)}, ${f.net >= goal ? 'on track' : `${euro(goal - f.net)} below`}` : 'At the end of the year', goal ? (f.net >= goal ? 'good' : 'bad') : ''),
        kpi('Over budget', count('over'), 'Categories with nothing left', count('over') ? 'bad' : 'good'),
        kpi('At risk', count('risk'), 'Categories that will go over at the usual pace'),
        kpi('On track', count('ok'), `of ${rows.length} categories`)),
      table(['Category', 'Status', '#Plan', '#Spent', '#Left', '#Per month', '#Usual month', '#Expected'], rows.map((r) => h('tr', {},
        h('td', {}, r.name), h('td', {}, h('span', { class: `status sev-${KINDS[r.state][0]}` }, h('span', { class: 'ico', 'aria-hidden': 'true' }, ui.ICON[KINDS[r.state][0]]), KINDS[r.state][1])),
        num(euro(r.target)), num(euro(r.spent)), num(euro(r.left), r.left < -0.5 ? 'over' : ''), num(open ? euro(r.perMonth) : '–'), num(euro(r.typical)), num(euro(r.expected), r.state === 'ok' ? '' : 'over')))))
  }

  // --- Cash flow, life events and safety ------------------------------------------

  function cash() {
    const { model, previous, complete } = state
    const base = data()
    const years = [model.year, base && model.nextBudget.year].filter(Boolean)
    const year = years.includes(state.cash.year) ? state.cash.year : years.at(-1)
    const next = year !== model.year
    const start = (id, name, key) => ({ id, name, year, items: base.items.map((i) => ({ ...i, amount: i[key] })) })
    const options = [...(next ? [start('budget', `${year} budget`, 'budget'), start('pace', 'If nothing changes', 'pace')] : [{ ...D.sheetPlan(model), id: 'budget' }]), ...plan().plans.filter((p) => p.year === year)]
    const chosen = options.find((p) => p.id === (state.cash.plan ?? plan().active)) ?? options[0]
    const balances = plan().balances
    const opening = balances[year] ?? null
    const events = plan().events.filter((e) => e.year === year)
    // Exceptional expenses must not set the timing of next year's costs.
    const input = { model: next ? A.repeatable(model, state.notes) : model, previous, complete, plan: chosen, opening: opening ?? 0 }
    const flow = D.cashFlow({ ...input, events })
    const without = D.cashFlow({ ...input, events: [] })
    const labels = MONTHS
    const negative = flow.months.filter((m) => m.net < 0)
    const known = opening !== null
    const line = [{ name: known ? 'Account balance' : 'Total since 1 January', color: 'var(--income)', type: 'line', area: true, values: flow.months.map((m) => m.balance) },
      ...(events.length ? [{ name: 'Without events', dash: true, type: 'line', values: without.months.map((m) => m.balance) }] : [])]
    const bars = [{ name: 'Income', color: 'var(--income)', values: flow.months.map((m) => m.income) }, { name: 'Costs', color: 'var(--expense)', values: flow.months.map((m) => m.expense) }]
    const reason = (m) => [m.done && 'Real amounts', m.lost > 0 && `${euro(m.lost)} less income`, m.extra > 0 && `${euro(m.extra)} for events`, m.peak && `${m.peak.name} is ${euro(m.peak.over)} above its average`].filter(Boolean).join('. ')
    return [
      h('div', { class: 'bar filters' },
        years.length > 1 && seg('Year', years.map((y) => [String(y), y === year, () => { Object.assign(state.cash, { year: y, plan: null }); ui.redraw('change') }])),
        seg('Plan', options.map((p) => [p.name, p === chosen, () => { state.cash.plan = p.id; ui.redraw('change') }]))),
      h('div', { class: 'filters fields' }, amount('cash-opening', `Account balance on 1 January ${year}, €`, opening, (v) => { const b = { ...balances }; if (v === null) delete b[year]; else b[year] = v; save({ balances: b }) })),
      h('div', { class: 'kpis' },
        kpi(known ? 'Lowest balance' : 'Lowest point', euro(flow.low.balance), `At the end of ${MONTHS[flow.low.month - 1]}`, flow.low.balance < 0 ? 'bad' : 'good'),
        kpi('You need on 1 January', euro(flow.needed), known ? (opening >= flow.needed ? `You have ${euro(opening)}` : `${euro(flow.needed - opening)} more than you have`) : 'To stay above zero all year', known && opening < flow.needed ? 'bad' : ''),
        kpi('Months with a deficit', negative.length, negative.map((m) => MONTHS[m.month - 1]).join(', ') || 'None', negative.length ? 'bad' : 'good'),
        kpi('Saved in the year', euro(flow.saved), events.length ? `Without events: ${euro(without.saved)}` : 'Income minus costs')),
      card(known ? 'Account balance at the end of each month' : 'Money left at the end of each month', `${known ? '' : 'Type your balance to see real account figures. '}The balance includes the money that you save. The timing comes from the months of ${previous ? 'the last two years' : 'this year'}, so it is an estimate.`, legend(line), chart({ label: 'Balance per month', labels, series: line })),
      card('Income and costs per month', 'Look for months where the costs are higher than the income.', legend(bars), chart({ label: 'Income and costs per month', labels, series: bars })),
      eventsCard(year, events, chosen),
      safetyCard(),
      card('Month by month', `${chosen.name}, ${year}.`, table(['Month', '#Income', '#Costs', '#Result', known ? '#Balance' : '#Total', 'What is special'], flow.months.map((m) => h('tr', {},
        h('td', {}, MONTHS[m.month - 1]), num(euro(m.income)), num(euro(m.expense)), num(signed(m.net), m.net < 0 ? 'over' : ''), num(euro(m.balance), m.balance < 0 ? 'over' : ''), h('td', { class: 'muted' }, reason(m)))),
      h('tr', {}, h('td', {}, 'Total'), num(euro(sum(flow.months, (m) => m.income))), num(euro(sum(flow.months, (m) => m.expense))), num(signed(flow.saved)), num(euro(flow.end)), h('td')))),
    ].filter(Boolean)
  }

  function eventsCard(year, events, chosen) {
    const field = (id, label, placeholder, attrs = {}) => h('div', {}, h('label', { for: id }, label), h('input', { id, placeholder, autocomplete: 'off', inputmode: 'decimal', ...attrs }))
    const lines = chosen.items.filter((i) => i.added)
    const form = h('form', { class: 'filters fields', onsubmit: (e) => {
      e.preventDefault()
      const get = (id) => form.querySelector(`#event-${id}`)
      const values = {}
      for (const id of ['monthly', 'once', 'lost', 'months']) {
        const el = get(id)
        const n = el.value.trim() ? A.parseAmount(el.value) : 0
        el.setCustomValidity(n === null || (id === 'months' && !Number.isInteger(n)) ? 'Type a number.' : '')
        if (!el.reportValidity()) return
        values[id] = n
      }
      const name = get('name').value.trim()
      get('monthly').setCustomValidity(values.monthly || values.once || values.lost ? '' : 'Type a cost or a loss of income.')
      if (!name || !get('monthly').reportValidity()) return
      save({ events: [...plan().events, { id: newId(), name, year, start: Number(get('start').value), replaces: get('replaces')?.value || null, ...values }] })
    }, oninput: (e) => e.target.setCustomValidity?.('') },
    field('event-name', 'Event', 'For example: New car', { required: true, maxlength: 40, inputmode: null }),
    choice('event-start', 'Starts in', MONTHS.map((m, i) => [i + 1, m]), 1),
    field('event-once', 'One-time cost, €', '0'), field('event-monthly', 'Cost per month, €', '0'),
    field('event-lost', 'Less income per month, €', '0'), field('event-months', 'Less income for how many months', 'Until December'),
    lines.length > 0 && choice('event-replaces', 'Replaces the budget line', [['', 'None'], ...lines.map((i) => [i.id, `${i.name} (${euro(i.amount)})`])], ''),
    h('button', { class: 'btn' }, 'Add event'))
    const text = (e) => [e.once > 0 && `${euro(e.once)} once`, e.monthly > 0 && `${euro(e.monthly)} per month`, e.lost > 0 && `${euro(e.lost)} less income per month${e.months ? ` for ${e.months} month(s)` : ''}`,
      e.replaces && `replaces "${chosen.items.find((i) => i.id === e.replaces)?.name ?? 'a budget line'}"`].filter(Boolean).join(', ')
    return card('Life events', 'Give a big change its real month: a child, a new car, a renovation, parental leave. If the budget has a line for it already, select that line, so the cost does not count twice.',
      events.length > 0 && h('ul', { class: 'plans events' }, [...events].sort((a, b) => a.start - b.start).map((e) => h('li', {},
        h('div', {}, h('b', {}, e.name), h('span', { class: 'tag' }, `From ${MONTHS[e.start - 1]}`)), h('span', { class: 'muted' }, text(e)),
        h('button', { class: 'link', 'aria-label': `Remove ${e.name}`, onclick: () => save({ events: plan().events.filter((x) => x.id !== e.id) }) }, 'Remove')))), form)
  }

  function safetyCard() {
    const { model, complete } = state
    const savings = plan().balances.savings ?? null
    const s = D.safety(model, complete, savings ?? 0)
    const months = (n) => (n === Infinity ? 'No limit' : savings === null ? '–' : `${n.toFixed(1)} months`)
    const names = { personA: `${PEOPLE.personA}'s income stops`, personB: `${PEOPLE.personB}'s income stops`, both: 'Both incomes stop' }
    const worst = s.cases.find((c) => c.stops === 'both')
    return card('Safety', `How long your savings last without an income. Usual costs are ${euro(s.normal)} per month. Essential costs are ${euro(s.essential)}: ${D.ESSENTIAL.join(', ')}.`,
      h('div', { class: 'filters fields' }, amount('cash-savings', 'Savings that you can use at once, €', savings, (v) => save({ balances: { ...plan().balances, savings: v ?? undefined } }))),
      table(['Situation', '#Income left per month', '#At usual costs', '#Essential costs only'], s.cases.map((c) => h('tr', {}, h('td', {}, names[c.stops]), num(euro(c.income)), num(months(c.normal)), num(months(c.essential))))),
      h('p', { class: 'muted' }, savings === null ? 'Type your savings to see the number of months.'
        : `A common target is 3 to 6 months of essential costs: ${euro(s.essential * 3)} to ${euro(s.essential * 6)}. You have ${worst.essential.toFixed(1)} months.`))
  }

  // --- Habits -------------------------------------------------------------------

  function habitsCard() {
    const { model, previous } = state
    const rows = D.habits(model, previous, { from: state.from, to: state.to, person: state.person })
    const tone = (v) => (v > 0.5 ? 'over' : '')
    return card('Price or habit?', `The change of each category since ${previous.year}, in two parts: you buy more often, or each purchase costs more. The last column shows what one purchase less is worth. Fixed and recurring payments are not here. One row in the sheet counts as one purchase.`,
      table(['Category', `#Purchases ${previous.year}`, `#Purchases ${model.year}`, `#Average ${previous.year}`, `#Average ${model.year}`, '#Change', '#More often', '#More expensive', 'One less purchase'], rows.map((r) => h('tr', {},
        h('td', {}, h('button', { class: 'link', onclick: () => ui.openCategory(r.name) }, r.name)), num(r.before.n), num(r.now.n), num(r.before.n ? cents(r.before.price) : '–'), num(r.now.n ? cents(r.now.price) : '–'),
        num(signed(r.diff)), num(signed(r.often), tone(r.often)), num(signed(r.price), tone(r.price)), h('td', { class: 'muted' }, r.fewer ? `per ${r.fewer.every}: ${euro(r.fewer.yearly)} per year` : '–')))))
  }

  // --- Tax credit ----------------------------------------------------------------

  function tax() {
    const { model, notes } = state
    const { groups, confirmed, possible } = D.taxCredit(model, plan().tax, notes)
    const total = (c) => c.personA + c.personB
    const who = (c) => `${PEOPLE.personA} ${euro(c.personA)}, ${PEOPLE.personB} ${euro(c.personB)}`
    const mark = (g, value) => { const t = { ...plan().tax }; if (t[g.key] === value) delete t[g.key]; else t[g.key] = value; save({ tax: t }) }
    const open = groups.filter((g) => g.status === null)
    return [
      h('div', { class: 'kpis' },
        kpi('Confirmed credit', euro(total(confirmed)), who(confirmed), 'good'),
        kpi('Possible credit', euro(total(possible)), who(possible)),
        kpi('Still to decide', open.length, `${euro(sum(open, (g) => g.total))} of expenses`, open.length ? 'bad' : 'good')),
      card('Healthcare and other deductible expenses', `Select "Yes" when an expense qualifies and you have the document. To add another expense, give it the label "${D.TAX.label}" in Transactions.`,
        table(['Expense', '#Rows', `#${PEOPLE.personA}`, `#${PEOPLE.personB}`, '#Total', 'Deductible?'], groups.map((g, n) => h('tr', {},
          h('td', {}, h('button', { class: 'link', onclick: () => ui.showTransactions({ search: g.name }) }, g.name)), num(g.count), num(euro(g.personA)), num(euro(g.personB)), num(euro(g.total)),
          h('td', {}, g.labelled ? h('span', { class: 'tag' }, 'Label') : h('div', { class: 'seg small', role: 'group', 'aria-label': `Is ${g.name} deductible?` }, [['Yes', true], ['No', false]].map(([text, v]) => h('button', { id: `tax-${n}-${text}`, 'aria-pressed': String(g.status === v), onclick: () => mark(g, v) }, text)))))),
        h('tr', {}, h('td', {}, 'Total'), num(sum(groups, (g) => g.count)), num(euro(sum(groups, (g) => g.personA))), num(euro(sum(groups, (g) => g.personB))), num(euro(sum(groups, (g) => g.total))), h('td')))),
      card('How the estimate works', '', h('ul', { style: 'margin:0;padding-left:18px' }, [
        `The credit is ${percent(D.TAX.rate)} of the total above ${cents(D.TAX.threshold)} per person and year.`,
        'Private visits generally need a traceable payment, such as a card or a bank transfer. Medicines and medical devices can be paid in cash.',
        'Keep each invoice or receipt. A refund from an insurance can lower the amount.',
        `The app splits shared expenses ${Math.round(A.SHARE.personA * 100)}/${Math.round(A.SHARE.personB * 100)}. The tax return uses the name on the invoice, so the real split can be different.`,
        'This is the Italian rule for healthcare costs, from the 2025 tax year. Other countries have other rules.', 'This is an estimate. Confirm it with your CAF or accountant.'].map((t) => h('li', {}, t)))),
    ]
  }

  // --- Contracts -------------------------------------------------------------------

  const due = () => D.dueContracts(active(), plan().contracts)
  const active = () => A.recurring(state.model).filter((r) => r.lastMonth >= Math.max(...state.complete, 1))

  function contracts() {
    const list = active()
    const all = plan().contracts
    const year = state.model.year + 1
    const freed = sum(list, (r) => r.yearly * (1 - A.activeMonths(year, all[r.key]?.end) / 12))
    const set = (r, field, value) => {
      const next = { ...all[r.key], [field]: value }
      if (!value) delete next[field]
      const contracts = { ...all, [r.key]: next }
      if (!Object.keys(next).length) delete contracts[r.key]
      save({ contracts })
    }
    const date = (r, n, field, type) => { const el = h('input', { id: `contract-${n}-${field}`, type, 'aria-label': `${field === 'end' ? 'Last month' : 'Review date'} of ${r.name}`, onchange: () => set(r, field, el.value) }); el.value = all[r.key]?.[field] ?? ''; return el }
    const when = (d) => (d.days < 0 ? `${-d.days} day(s) late` : d.days === 0 ? 'today' : `in ${d.days} day(s)`)
    const reminders = due()
    return card('End dates and reviews', `Type the last month of a payment that ends, such as an instalment. Type a review date to compare prices before a contract renews. A reminder shows 60 days before each date. ${freed > 0.5 ? `Payments that end give you ${euro(freed)} back in ${year}.` : ''}`,
      reminders.length > 0 && h('div', { class: 'findings' }, reminders.map((d) => finding({ id: `contract:${d.kind}`, severity: d.days < 0 ? 'bad' : 'warn', title: d.kind === 'end' ? `${d.name} ends ${when(d)}` : `Review ${d.name} ${when(d)}`,
        text: d.kind === 'end' ? `Decide now where ${euro(d.amount)} per month goes after ${d.date}.` : `It costs ${euro(d.yearly)} per year. Compare prices or cancel it, then type the next review date.` }))),
      table(['Payment', '#Per month', 'Last month', 'Review on', `#Cost in ${year}`], list.map((r, n) => h('tr', {}, h('td', {}, r.name), num(cents(r.amount)), h('td', {}, date(r, n, 'end', 'month')), h('td', {}, date(r, n, 'review', 'date')), num(euro(r.amount * A.activeMonths(year, all[r.key]?.end)))))))
  }

  return { plans, tracking, cash, habitsCard, tax, contracts, due }
}
