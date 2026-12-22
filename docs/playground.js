// A sandbox for next year. It changes only its own copy of the figures, never the sheet.
import { balance, euro, fitToGoal, parseAmount, percent, signed } from './analytics.js'
import { h, legend, tween } from './charts.js'

// The demo and your own data keep separate figures.
const key = () => `expenses-dashboard:playground:${document.documentElement.dataset.data}`
const STEP = 60 // €5 per month
const CHIP = 600 // €50 per month
const POT = 'savings'
const LIMIT = 10_000_000

const load = () => { try { return JSON.parse(localStorage.getItem(key())) ?? {} } catch { return {} } }
const finite = (v, fallback) => (Number.isFinite(v) ? v : fallback)

let current
/** The figures on the screen, in the form of a saved plan. */
export const currentPlan = () => current()
/** Puts a saved plan in the playground. The next draw shows it. */
export const openPlan = (plan) => localStorage.setItem(key(), JSON.stringify({
  values: Object.fromEntries(plan.items.map((i) => [i.id, i.amount])), goal: plan.goal, locked: load().locked,
  custom: plan.items.filter((i) => i.custom).map(({ id, name }) => ({ id, name })),
}))

export function playgroundView(data, year, hasPrevious, seg, added = null) {
  const old = load()
  const planGoal = data.goal
  // The user's own categories exist only here, so they have no budget, pace or last year.
  let custom = (Array.isArray(old.custom) ? old.custom : []).filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
  const items = [...data.items, ...custom.map((c) => ({ ...c, budget: 0, pace: 0, before: null, floor: 0, added: true, custom: true }))]
  const costs = items.filter((i) => !i.income)
  // A sync can add or remove items. Keep the saved values that still have an item.
  let values = Object.fromEntries(items.map((i) => [i.id, finite(old.values?.[i.id], i.budget)]))
  let goal = finite(old.goal, planGoal)
  let locked = Array.isArray(old.locked) ? old.locked : items.filter((i) => i.locked).map((i) => i.id)
  let stop = () => {}
  current = () => ({ goal, items: items.map(({ id, name, income, custom, added }) => ({ id, name, income, custom, added, amount: values[id] })) })

  const save = () => localStorage.setItem(key(), JSON.stringify({ values, goal, locked, custom }))
  const say = (text) => { status.textContent = text }
  const starts = [[`${year} budget`, 'budget'], ['If nothing changes', 'pace'], hasPrevious && [`Like ${year - 2}`, 'before']].filter(Boolean)
  const startValues = (key) => Object.fromEntries(items.map((i) => [i.id, i.custom ? values[i.id] : i[key] ?? 0]))

  /** Draws the view again after the list of categories changes. */
  function redraw(id) {
    stop()
    save()
    const next = playgroundView(data, year, hasPrevious, seg, id)
    root.replaceWith(next)
    const target = document.getElementById(id ? slug(id) : 'play-new-name')
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest' })
  }

  function addForm() {
    const name = h('input', { id: 'play-new-name', required: true, maxlength: 40, placeholder: 'For example: Car loan', autocomplete: 'off', oninput: () => name.setCustomValidity('') })
    const amount = h('input', { id: 'play-new-amount', type: 'number', required: true, min: 0, max: 100000, step: 'any', inputmode: 'decimal', placeholder: '100' })
    return h('form', {
      class: 'play-add filters',
      onsubmit: (e) => {
        e.preventDefault()
        const text = name.value.trim()
        const taken = items.some((i) => !i.income && i.name.toLowerCase() === text.toLowerCase())
        if (!text || taken) {
          name.setCustomValidity(taken ? 'This category exists already. Use another name.' : 'Write a name.')
          return name.reportValidity()
        }
        const id = `custom-${Date.now().toString(36)}`
        custom = [...custom, { id, name: text }]
        values = { ...values, [id]: Number(amount.value) * 12 }
        redraw(id)
      },
    },
    h('div', {}, h('label', { for: 'play-new-name' }, 'New category'), name),
    h('div', {}, h('label', { for: 'play-new-amount' }, '€ per month'), amount),
    h('button', { class: 'btn' }, 'Add category'))
  }

  function remove(item) {
    custom = custom.filter((c) => c.id !== item.id)
    locked = locked.filter((id) => id !== item.id)
    redraw()
  }

  /** Moves every figure to a new situation. A new drag stops the movement. */
  function moveTo(target, message) {
    stop()
    const from = values
    stop = tween((p) => {
      values = p === 1 ? target : Object.fromEntries(items.map((i) => [i.id, from[i.id] + (target[i.id] - from[i.id]) * p]))
      update()
      if (p === 1) save()
    })
    say(message)
  }

  // --- Money chips: drag €50 per month from one place to another ---

  const nameOf = (id) => (id === POT ? 'Savings' : items.find((i) => i.id === id).name)
  function chip(from) {
    let start = null
    let over = null
    const mark = (el) => { over?.classList.remove('over'); over = el; over?.classList.add('over') }
    const end = (e, drop) => {
      if (!start) return
      const [x, y] = [e.clientX - start.x, e.clientY - start.y]
      const to = drop && over?.dataset.drop
      start = null
      mark(null)
      el.classList.remove('held')
      document.body.classList.remove('dragging')
      el.style.transform = ''
      if (!to) return tween.back(el, x, y)
      const amount = from === POT ? CHIP : Math.min(CHIP, values[from])
      const target = { ...values }
      if (from !== POT) target[from] -= amount
      if (to !== POT) target[to] += amount
      moveTo(target, `Moved ${euro(amount)} per year from ${nameOf(from)} to ${nameOf(to)}.`)
    }
    const el = h('span', {
      class: 'chip', 'aria-hidden': 'true', title: 'Drag this money to another category or to the savings',
      onpointerdown: (e) => {
        if (e.button || (from !== POT && values[from] <= 0)) return
        stop()
        start = { x: e.clientX, y: e.clientY }
        el.setPointerCapture(e.pointerId)
        el.classList.add('held')
        document.body.classList.add('dragging')
      },
      onpointermove: (e) => {
        if (!start) return
        el.style.transform = `translate(${e.clientX - start.x}px, ${e.clientY - start.y}px) scale(1.12) rotate(-3deg)`
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]')
        mark(target && target.dataset.drop !== from ? target : null)
      },
      onpointerup: (e) => end(e, true),
      onpointercancel: (e) => end(e, false),
    }, '€50')
    return el
  }

  // --- Sliders ---

  const slug = (id) => `play-${id.replace(/\W+/g, '-')}`
  const place = (el, value, max) => el.style.setProperty('--p', Math.min(1, Math.max(0, value / max)))
  /** An amount that you can type. It shows the plain number while you edit it. Enter saves, Escape cancels. */
  function field(id, label, read, write) {
    let raw = null
    const el = h('input', {
      class: 'amount', id: `${slug(id)}-exact`, inputmode: 'decimal', autocomplete: 'off', 'aria-label': label, title: 'Type an exact amount',
      onfocus: () => { raw = String(Math.round(read() * 100) / 100); el.value = raw; el.select() },
      onkeydown: (e) => {
        if (e.key === 'Escape') el.value = raw
        if (e.key === 'Enter' || e.key === 'Escape') el.blur()
      },
      onblur: () => {
        const text = el.value.trim()
        const amount = parseAmount(text)
        const changed = text !== raw
        raw = null
        if (changed && (amount === null || amount > LIMIT)) say(`"${text}" is not a valid amount. The figure did not change.`)
        else if (changed) { stop(); write(amount); say(`${label}: ${euro(amount)}.`) }
        update()
        if (changed) save()
      },
    })
    return { el, draw: () => { if (raw === null) { el.value = euro(read()); el.style.width = `calc(${el.value.length}ch + 12px)` } } }
  }

  function slider(id, name, max, read, write, marks = []) {
    const input = h('input', {
      type: 'range', id: slug(id), min: 0, max, step: STEP, 'aria-label': `${name}, per year`,
      oninput: () => { stop(); say(''); write(Number(input.value)); update() }, onchange: save,
    })
    return { input, draw: () => {
      // A typed amount or a chip can go past the end of the track. Make the track longer.
      if (read() > max) input.max = max = Math.ceil((read() * 1.25) / 600) * 600
      for (const [el, value] of marks) place(el, value, max)
      input.value = read(); place(input, read(), max); input.setAttribute('aria-valuetext', `${euro(read())} per year`)
    } }
  }

  const rows = items.map((i) => {
    // Each track has room for twice the highest known amount.
    const known = Math.max(i.budget, i.pace, i.before ?? 0, i.custom ? values[i.id] : 0, 600)
    const max = Math.ceil(Math.max(known * (i.income ? 1.5 : 2), values[i.id]) / 600) * 600
    const write = (v) => { values = { ...values, [i.id]: v } }
    const marks = [i.before !== null && !i.added && ['before', i.before], !i.added && ['pace', i.pace], !i.custom && ['budget', i.budget]]
      .filter(Boolean).map(([kind, value]) => [h('i', { class: `tick ${kind}` }), value])
    const range = slider(i.id, i.name, max, () => values[i.id], write, marks)
    const year = field(i.id, `${i.name}, per year`, () => values[i.id], write)
    const month = field(`${i.id}-month`, `${i.name}, per month`, () => values[i.id] / 12, (v) => write(v * 12))
    const note = h('em')
    const lock = !i.income && h('button', {
      class: 'lock', id: `${slug(i.id)}-lock`,
      onclick: () => { locked = locked.includes(i.id) ? locked.filter((x) => x !== i.id) : [...locked, i.id]; save(); update() },
    })
    const el = h('div', { class: `play-row${i.income ? ' income' : ''}${i.id === added ? ' new' : ''}`, 'data-drop': i.income ? null : i.id },
      h('div', { class: 'play-name' }, h('label', { for: slug(i.id) }, i.name),
        i.custom && h('button', { class: 'link', 'aria-label': `Remove ${i.name}`, onclick: () => remove(i) }, 'Remove')),
      h('div', { class: 'play-value' }, year.el, h('span', { class: 'muted' }, month.el, ' a month', note)), h('div', { class: 'play-tools' }, lock, !i.income && chip(i.id)),
      h('div', { class: 'track' }, range.input, marks.map(([el]) => el)))
    return {
      i, el,
      draw() {
        const v = values[i.id]
        const diff = v - i.budget
        range.draw()
        year.draw()
        month.draw()
        note.textContent = i.custom || Math.abs(diff) < 0.5 ? '' : ` ${signed(diff)} vs budget`
        if (!lock) return
        const on = locked.includes(i.id)
        lock.textContent = on ? 'Locked' : 'Lock'
        lock.setAttribute('aria-pressed', String(on))
        lock.setAttribute('aria-label', `Lock ${i.name}: the goal button does not change it`)
      },
    }
  })

  // --- Result: the income as a jar, with the costs on top and the savings below ---

  const headline = h('h2')
  const detail = h('p')
  const status = h('p', { class: 'play-status', role: 'status' })
  const pot = h('div', { class: 'part pot' }, h('span', {}, 'Savings'), h('b'))
  const parts = [...costs].reverse().map((i) => ({ i, el: h('button', {
    class: 'part', tabindex: -1, 'aria-hidden': 'true',
    onclick: () => { const input = document.getElementById(slug(i.id)); input.scrollIntoView({ block: 'center', behavior: 'smooth' }); input.focus({ preventScroll: true }) },
  }, h('span', {}, i.name), h('b')) }))
  const incomeLine = h('div', { class: 'level' }, h('span', {}, 'Income'))
  const goalLine = h('div', { class: 'level goal' }, h('span', {}, 'Goal'))
  const jar = h('div', { class: 'jar', 'data-drop': POT }, pot, parts.map((p) => p.el), goalLine, incomeLine)
  const highest = Math.max(...['budget', 'pace', 'before'].map((k) => balance(items, startValues(k)).income)) * 1.06 || 1

  const goalAmount = field('goal', 'Savings goal', () => goal, (v) => { goal = v })
  const goalRange = slider('goal', 'Savings goal', Math.ceil(Math.max(planGoal * 1.6, goal, 6000) / 600) * 600, () => goal, (v) => { goal = v })
  const fitButton = h('button', {
    class: 'btn primary', id: 'play-fit',
    onclick: () => { const f = fitToGoal(items, values, locked, goal); moveTo(f.values, `Each open category is ${percent(f.cut)} lower. The savings reach the goal.`) },
  })
  const fitNote = h('p', { class: 'muted' })
  const startButtons = seg('Start from', starts.map(([text, key]) => [text, false, () => moveTo(startValues(key), `The figures start from "${text}".`)]))

  function part(el, from, amount, scale) {
    const size = (100 * Math.max(0, amount)) / scale
    el.style.bottom = `${(100 * from) / scale}%`
    el.style.height = `${size}%`
    el.classList.toggle('small', size < 4.4)
    el.title = `${el.firstChild.textContent}: ${euro(amount)}`
    el.lastChild.textContent = euro(amount)
  }

  function update() {
    const { income, expense, saved } = balance(items, values)
    const scale = Math.max(highest, income * 1.06, expense * 1.06)
    const reached = saved >= goal - 0.5
    for (const row of rows) row.draw()
    goalRange.draw()
    goalAmount.draw()

    headline.textContent = saved < 0 ? `You are short by ${euro(-saved)}` : `You save ${euro(saved)}`
    detail.textContent = `${euro(saved / 12)} a month${income ? `, ${percent(saved / income)} of income` : ''}. ${reached ? 'The goal is reached.' : `${euro(goal - saved)} below the goal.`}`
    result.classList.toggle('short', saved < 0)
    result.classList.toggle('reached', reached)

    part(pot, 0, saved, scale)
    let at = Math.max(0, saved)
    for (const { i, el } of parts) { part(el, at, values[i.id], scale); at += values[i.id] }
    incomeLine.style.bottom = `${(100 * income) / scale}%`
    goalLine.style.bottom = `${(100 * goal) / scale}%`

    const { cut } = fitToGoal(items, values, locked, goal)
    fitButton.disabled = cut === 0 || cut > 1
    fitButton.textContent = reached ? 'Goal reached' : 'Cut to reach the goal'
    fitNote.textContent = reached ? (saved - goal > 0.5 ? `You have ${euro(saved - goal)} to spare. Move it to a category or raise the goal.` : 'There is no money to spare.')
      : cut > 1 ? 'Cuts in the open categories are not enough. Add income, unlock a category or lower the goal.'
        : `This makes each open category ${percent(cut)} lower. Recurring and locked costs stay.`

    starts.forEach(([, key], n) => {
      const t = startValues(key)
      startButtons.children[n].setAttribute('aria-pressed', String(items.every((i) => Math.abs(t[i.id] - values[i.id]) < 0.5)))
    })
  }

  const group = (title, sub, list, ...extra) => h('section', { class: 'card' }, h('h2', {}, title), h('p', { class: 'sub' }, sub), ...extra, list.map((r) => r.el))
  const result = h('aside', { class: 'play-result', 'aria-label': 'Result' },
    h('div', { class: 'play-head', 'data-drop': POT }, headline, detail),
    h('div', { class: 'play-jar' }, jar, chip(POT)),
    h('div', { class: 'play-goal' },
      h('div', { class: 'play-goal-name' }, h('label', { for: slug('goal') }, 'Savings goal'), goalAmount.el),
      h('div', { class: 'track' }, goalRange.input), fitButton, fitNote))
  const marks = [{ name: `${year} budget`, color: 'var(--ink)' }, { name: `${year - 1} pace`, color: 'var(--expense)' }, hasPrevious && { name: `${year - 2}`, color: 'var(--previous)' }].filter(Boolean)

  const root = h('div', { class: 'play' },
    h('div', {},
      h('div', { class: 'play-start' }, h('span', { class: 'muted' }, 'Start from'), startButtons), status,
      group('Income', 'Drag a slider, or select an amount and type the exact number.', rows.filter((r) => r.i.income), legend(marks)),
      group('Costs', 'Drag a slider, type an exact amount, or drag a €50 chip to another category or to the savings. A chip moves €50 per month. Each track has its own scale; the jar shows the true proportions.', rows.filter((r) => !r.i.income)), addForm()),
    result)
  update()
  if (added) say(`Added ${nameOf(added)}: ${euro(values[added])} per year.`)
  return root
}
