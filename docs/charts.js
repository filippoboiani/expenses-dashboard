// Small SVG charts. All text goes through textContent, because sheet data is not trusted markup.
import { MONTHS, euro, signed, sum } from './analytics.js'

const build = (create) => (tag, attrs = {}, ...children) => {
  const el = create(tag)
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
export const h = build((t) => document.createElement(t))
const s = build((t) => document.createElementNS('http://www.w3.org/2000/svg', t))

// --- Motion -------------------------------------------------------------------
// Motion shows what changed after a navigation or a filter. The page sets `on`; other redraws stay still.
// Every animation ends in the normal state, so the page is complete without it.
export const motion = { on: false }
const still = matchMedia('(prefers-reduced-motion: reduce)')
const EASE = 'cubic-bezier(.22,1,.36,1)'
function play(el, moving, frames, duration = 650, delay = 0) {
  if (moving && !still.matches) el.animate(frames, { duration, delay, easing: EASE, fill: 'backwards' })
  return el
}
/** Runs `step` from 0 to 1. Returns a function that stops it. */
export function tween(step, duration = 550) {
  if (still.matches) { step(1); return () => {} }
  let frame
  const t0 = performance.now()
  const tick = (t) => {
    const p = Math.min(1, Math.max(0, (t - t0) / duration))
    step(p === 1 ? 1 : 1 - (1 - p) ** 4)
    if (p < 1) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}
/** Brings a dragged element back to its place. */
tween.back = (el, x, y) => { play(el, true, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], 350) }
const WIPE = [{ clipPath: 'inset(-20px 100% -20px -20px)' }, { clipPath: 'inset(-20px -20px -20px -20px)' }]

const shown = new Map()
/** Counts the first number in the text from its previous value to its new value. */
export function roll(el, key) {
  const text = el.textContent
  const match = text.match(/\d[\d,]*(?:\.(\d+))?/)
  if (!match) return el
  const end = Number(match[0].replaceAll(',', ''))
  const start = shown.get(key) ?? 0
  shown.set(key, end)
  if (!motion.on || still.matches || start === end) return el
  const digits = match[1]?.length ?? 0
  const t0 = performance.now()
  const step = (t) => {
    const p = Math.min(1, Math.max(0, (t - t0) / 700))
    const value = start + (end - start) * (1 - (1 - p) ** 4)
    el.textContent = p === 1 ? text : text.replace(match[0], value.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }))
    if (p < 1 && el.isConnected) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
  return el
}

/** Draws at the real width, so chart text keeps its size on every screen. */
function fit(draw) {
  const host = h('div', { class: 'plot' })
  let moving = motion.on
  let last = 0
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width)
    if (!width || width === last) return
    last = width
    host.replaceChildren(draw(width, moving))
    moving = false
  }).observe(host)
  return host
}

const tip = h('div', { class: 'tip', hidden: true, role: 'status' })
document.body.append(tip)
const hideTip = () => { tip.hidden = true }

function showTip(event, title, rows) {
  tip.replaceChildren(h('div', { class: 'muted' }, title), ...rows.map((r) =>
    h('div', { class: 'row' }, h('i', { style: `background:${r.color}` }), h('strong', { style: 'margin:0' }, r.text ?? euro(r.value)), h('span', { class: 'muted' }, r.name))))
  tip.hidden = false
  const box = event.currentTarget.getBoundingClientRect()
  const x = event.clientX || box.right
  const y = event.clientY || box.top
  tip.style.left = `${Math.min(x + 14, innerWidth - tip.offsetWidth - 8)}px`
  tip.style.top = `${Math.max(8, Math.min(y + 14, innerHeight - tip.offsetHeight - 8))}px`
}

export const legend = (series) => h('div', { class: 'legend' }, series.map((x) =>
  h('span', {}, h('i', x.dash ? { class: 'dash' } : { style: `background:${x.color}` }), x.name)))

function ticks(min, max) {
  if (min === max) max = min + 1 // All values are the same, for example zero in an empty sheet.
  const rough = (max - min || 1) / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= rough)
  const out = []
  for (let v = Math.floor(min / step) * step; v < max + step; v += step) out.push(v)
  return out
}

const picker = (pick) => pick && {
  tabindex: 0, role: 'button', class: 'pick', onclick: pick,
  onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } },
}

const heights = new Map()
/**
 * series: [{ name, color, values, type: 'bar' | 'line', dash }]. All series share one axis.
 * reference: { name, value } draws a dashed horizontal line.
 * axis: optional short texts below the axis, one per label. An empty text shows nothing.
 */
export const chart = ({ labels, axis, series, reference, label, height = 260 }) => fit((width, moving) => {
  const pad = { l: 58, r: 8, t: 14, b: 26 }
  const all = [...series.flatMap((x) => x.values), reference?.value ?? 0, 0]
  const scale = ticks(Math.min(...all), Math.max(...all))
  const [lo, hi] = [scale[0], scale.at(-1)]
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b)
  const band = (width - pad.l - pad.r) / labels.length
  const mid = (i) => pad.l + band * (i + 0.5)
  const bars = series.filter((x) => x.type !== 'line')
  const bw = Math.min(26, (band * 0.76) / Math.max(bars.length, 1))

  const bar = (x, v) => {
    const top = Math.abs(y(v) - y(0))
    const r = Math.max(0, Math.min(5, top, bw / 2 - 1))
    const d = v >= 0 ? -1 : 1
    return `M${x},${y(0)} v${d * (top - r)} q0,${d * r} ${r},${d * r} h${bw - 2 - 2 * r} q${r},0 ${r},${-d * r} v${-d * (top - r)} z`
  }
  // A bar grows from its previous height, so a filter change shows the difference.
  const grown = (el, x, i, v) => {
    const key = `${label}|${x.name}|${labels[i]}`
    const from = heights.get(key) ?? 0
    const size = y(0) - y(v)
    heights.set(key, size)
    el.style.transformOrigin = `0 ${y(0)}px`
    return play(el, moving, [{ transform: `scaleY(${from * size > 0 ? from / size : 0})` }, { transform: 'scaleY(1)' }], 650, from ? 0 : i * 25)
  }
  const rows = (i) => [
    ...series.filter((x) => x.values[i] !== null).map((x) => ({ name: x.name, value: x.values[i], color: x.dash ? 'var(--ink2)' : x.color })),
    ...(reference ? [{ name: reference.name, value: reference.value, color: 'var(--ink2)' }] : []),
  ]
  return s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': label },
    scale.map((v) => [
      s('line', { x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)' }),
      s('text', { x: pad.l - 10, y: y(v) + 4, 'text-anchor': 'end' }, euro(v)),
    ]).flat(),
    labels.map((t, i) => s('text', { x: mid(i), y: height - 6, 'text-anchor': 'middle' }, axis?.[i] ?? (band < 30 ? t[0] : t))),
    bars.flatMap((x, k) => x.values.map((v, i) => v ? grown(s('path', { d: bar(mid(i) + (k - bars.length / 2) * bw + 1, v), fill: x.color }), x, i, v) : null)),
    reference && s('line', { x1: pad.l, x2: width - pad.r, y1: y(reference.value), y2: y(reference.value), stroke: 'var(--ink2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }),
    series.filter((x) => x.type === 'line').map((x) => {
      const points = x.values.map((v, i) => (v === null ? null : [mid(i), y(v)])).filter(Boolean)
      const path = points.map((p) => p.join()).join(' ')
      return play(s('g', {},
        x.area && s('polygon', { points: `${points[0][0]},${y(0)} ${path} ${points.at(-1)[0]},${y(0)}`, fill: x.color, opacity: 0.12 }),
        s('polyline', { points: path, fill: 'none', stroke: x.dash ? 'var(--ink2)' : x.color, 'stroke-width': x.dash ? 1.5 : 2.5, 'stroke-dasharray': x.dash && '6 4', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
        !x.dash && s('circle', { cx: points.at(-1)[0], cy: points.at(-1)[1], r: 5, fill: x.color, stroke: 'var(--page)', 'stroke-width': 2 })),
      moving, WIPE, 900)
    }),
    labels.map((t, i) => {
      const show = (e) => showTip(e, t, rows(i))
      return s('rect', {
        class: 'hit', x: pad.l + band * i, y: pad.t, width: band, height: height - pad.t - pad.b, rx: 6, tabindex: 0, role: 'img',
        'aria-label': `${t}: ${rows(i).map((r) => `${r.name} ${euro(r.value)}`).join(', ')}`,
        onpointermove: show, onfocus: show, onpointerleave: hideTip, onblur: hideTip,
      })
    }))
})

/** Money flow: income sources on the left, categories and savings on the right. Width is proportional to euros. */
export const flow = ({ sources, uses, label, onpick }) => fit((width, moving) => {
  const total = sum(sources, (x) => x.value)
  const k = 300 / total
  const [slot, gap, node] = [23, 3, 6]
  // Small flows get a minimum slot, so their labels never overlap.
  const stack = (list) => {
    let y = 0
    const out = list.map((x) => {
      const size = Math.max(1.5, x.value * k)
      const room = Math.max(size, slot)
      const item = { ...x, size, y: y + (room - size) / 2 }
      y += room + gap
      return item
    })
    return { list: out, height: y - gap }
  }
  const [left, right] = [stack(sources), stack(uses)]
  const height = Math.max(left.height, right.height, 300)
  const middle = Math.round(width * (width < 600 ? 0.42 : 0.36))
  const pool = (height - 300) / 2
  const ribbon = (x0, y0, x1, y1, size) => {
    const m = (x0 + x1) / 2
    return `M${x0},${y0} C${m},${y0} ${m},${y1} ${x1},${y1} v${size} C${m},${y1 + size} ${m},${y0 + size} ${x0},${y0 + size} z`
  }
  const side = ({ list, height: used }, isSource) => {
    let at = pool
    const shift = (height - used) / 2
    return list.map((x) => {
      const y = x.y + shift
      const start = at
      at += x.value * k
      const show = (e) => showTip(e, x.name, [{ name: `${((100 * x.value) / total).toFixed(1)}% of the flow`, value: x.value, color: x.color }])
      const pick = !isSource && x.pick && picker(() => { hideTip(); onpick(x.name) })
      return s('g', { ...pick, class: `ribbon ${pick ? 'pick' : ''}`, 'aria-label': `${x.name}: ${euro(x.value)}`, onpointermove: show, onpointerleave: hideTip, onfocus: show, onblur: hideTip },
        s('path', { d: isSource ? ribbon(node, y, middle, start, x.size) : ribbon(middle + node, start, width - node, y, x.size), fill: x.color }),
        // Thin flows need a larger target than their ribbon.
        s('rect', { x: isSource ? 0 : width - 190, y: y + x.size / 2 - slot / 2, width: 190, height: slot, fill: 'transparent' }),
        s('rect', { x: isSource ? 0 : width - node, y, width: node, height: x.size, rx: Math.min(3, x.size / 2), fill: x.color }),
        s('text', { x: isSource ? node + 10 : width - node - 10, y: y + x.size / 2 + 4, 'text-anchor': isSource ? 'start' : 'end' },
          x.name, s('tspan', { class: 'strong', dx: 7 }, euro(x.value))))
    })
  }
  return play(s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': label },
    side(left, true), side(right, false),
    s('rect', { x: middle, y: pool, width: node, height: 300, rx: 3, fill: 'var(--ink)' })), moving, WIPE, 1100)
})

/** Shared frame for the two row charts: name on the left, marks in the middle, value on the right. */
const rowChart = ({ rows, values, label, onpick, grid = true, value, tipOf, marks }) => fit((width, moving) => {
  const [line, left, right] = [34, Math.min(170, width * 0.36), 104]
  const [lo, hi] = [Math.min(0, ...values), Math.max(...values) || 1]
  const scale = ticks(lo, hi).filter((v) => v >= lo && v <= hi)
  const x = (v) => left + ((v - lo) / (hi - lo)) * (width - left - right)
  const bottom = rows.length * line
  const height = bottom + (grid ? 22 : 4)
  const lines = grid ? scale.filter((_, i) => width > 620 || i % 2 === 0) : [0]
  return s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': label },
    lines.flatMap((v) => [
      s('line', { x1: x(v), x2: x(v), y1: 0, y2: bottom, stroke: v === 0 ? 'var(--axis)' : 'var(--grid)' }),
      grid && s('text', { x: x(v), y: height - 4, 'text-anchor': 'middle' }, euro(v))]),
    rows.map((r, i) => {
      const y = i * line + line / 2
      const pick = onpick && r.pick !== false && picker(() => { hideTip(); onpick(r.name) })
      const show = (e) => showTip(e, r.name, tipOf(r))
      return s('g', { ...pick, class: `line ${pick ? 'pick' : ''}`, 'aria-label': `${r.name}: ${tipOf(r).map((t) => `${t.name} ${t.text ?? euro(t.value)}`).join(', ')}`, onpointermove: show, onpointerleave: hideTip, onfocus: show, onblur: hideTip },
        s('rect', { class: 'hit', x: 0, y: y - line / 2, width, height: line, rx: 6 }),
        s('text', { class: r.total ? 'strong' : 'name', x: 6, y: y + 4 }, r.name),
        marks(r, i, x, y, line, moving),
        s('text', { class: 'strong', x: width - 6, y: y + 4, 'text-anchor': 'end' }, value(r)))
    }))
})

/** Steps from one total to another. steps: [{ name, from, to, total }]. */
export const waterfall = ({ steps, label, onpick }) => rowChart({
  rows: steps, values: steps.flatMap((r) => [r.from, r.to]), label, onpick, grid: false,
  value: (r) => (r.total ? euro(r.to) : signed(r.to - r.from)),
  tipOf: (r) => [{ name: r.total ? 'saved' : 'effect on savings', text: r.total ? euro(r.to) : signed(r.to - r.from), color: colorOf(r) }],
  marks: (r, i, x, y, line, moving) => {
    const [a, b] = [x(Math.min(r.from, r.to)), x(Math.max(r.from, r.to))]
    const bar = s('rect', { x: a, y: y - 9, width: Math.max(2, b - a), height: 18, rx: 4, fill: colorOf(r) })
    bar.style.transformOrigin = `${x(r.from)}px 0`
    return [play(bar, moving, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 450, i * 70),
      i < steps.length - 1 && s('line', { x1: x(r.to), x2: x(r.to), y1: y + 9, y2: y + line - 9, stroke: 'var(--axis)' })]
  },
})
const colorOf = (r) => (r.total ? 'var(--ink2)' : r.to >= r.from ? 'var(--income)' : 'var(--expense)')

/** Two values per row. rows: [{ name, a, b }], pair: [{ name, color }, { name, color }]. */
export const dumbbell = ({ rows, pair, label, onpick }) => rowChart({
  rows, values: rows.flatMap((r) => [r.a, r.b]), label, onpick, value: (r) => signed(r.b - r.a),
  tipOf: (r) => [{ ...pair[0], value: r.a }, { ...pair[1], value: r.b }],
  marks: (r, i, x, y, _, moving) => {
    const bar = s('line', { x1: x(r.a), x2: x(r.b), y1: y, y2: y, stroke: pair[1].color, 'stroke-width': 3, opacity: 0.45 })
    bar.style.transformOrigin = `${x(r.a)}px 0`
    const delay = i * 35
    return [play(bar, moving, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 600, delay),
      s('circle', { cx: x(r.a), cy: y, r: 5, fill: pair[0].color, stroke: 'var(--page)', 'stroke-width': 2 }),
      play(s('circle', { cx: x(r.b), cy: y, r: 6.5, fill: pair[1].color, stroke: 'var(--page)', 'stroke-width': 2 }), moving,
        [{ transform: `translateX(${x(r.a) - x(r.b)}px)` }, { transform: 'none' }], 600, delay)]
  },
})

/** One square per day. A stronger colour is a more expensive day. days: Map of ISO date to { total, count }. */
export const calendar = ({ days, year, from, to, label, onpick }) => fit((width, moving) => {
  const iso = (d) => d.toISOString().slice(0, 10)
  const first = new Date(Date.UTC(year, from - 1, 1))
  const count = Math.round((Date.UTC(year, to, 1) - first) / 864e5)
  const lead = (first.getUTCDay() + 6) % 7
  const weeks = Math.ceil((lead + count) / 7)
  const cell = Math.max(12, Math.min(22, (width - 34) / weeks))
  const ordered = [...days.values()].map((d) => d.total).sort((a, b) => a - b)
  // One very large payment must not make all other days look empty.
  const top = ordered[Math.floor(ordered.length * 0.95)] || 1
  const [w, height] = [34 + weeks * cell, 22 + 7 * cell]
  const list = Array.from({ length: count }, (_, i) => {
    const date = new Date(first.getTime() + i * 864e5)
    return { date, key: iso(date), col: Math.floor((lead + i) / 7), row: (lead + i) % 7 }
  })
  return h('div', { class: 'scroll' }, play(s('svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': label },
    ['Mon', 'Wed', 'Fri'].map((d, i) => s('text', { x: 0, y: 22 + (i * 2 + 0.5) * cell + 4 }, d)),
    list.filter((d) => d.date.getUTCDate() === 1).map((d) => s('text', { x: 34 + (d.col + (d.row ? 1 : 0)) * cell, y: 12 }, MONTHS[d.date.getUTCMonth()])),
    list.map(({ key, date, col, row }) => {
      const day = days.get(key)
      const depth = day ? Math.round(18 + 82 * Math.sqrt(Math.min(1, Math.max(0, day.total) / top))) : 0
      const show = (e) => showTip(e, date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
        [{ name: `${day?.count ?? 0} expense(s)`, value: day?.total ?? 0, color: day ? 'var(--expense)' : 'var(--grid)' }])
      return s('rect', {
        class: `day ${day ? 'pick' : ''}`, x: 34 + col * cell, y: 22 + row * cell, width: cell - 3, height: cell - 3, rx: 3,
        fill: day ? `color-mix(in srgb, var(--expense) ${depth}%, var(--page))` : 'var(--grid)',
        onpointermove: show, onpointerleave: hideTip, onclick: day && (() => { hideTip(); onpick(key) }),
      })
    })), moving, WIPE, 900))
})

/** A small line without axes. `old` is the same period last year, in grey. */
export function spark(values, color, old) {
  const all = [...values, ...(old ?? [])]
  const [lo, hi] = [Math.min(...all), Math.max(...all)]
  const line = (list, stroke) => list?.length > 1 && s('polyline', {
    points: list.map((v, i) => `${(i / (list.length - 1)) * 100},${29 - ((v - lo) / (hi - lo || 1)) * 26}`).join(' '),
    fill: 'none', stroke, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round',
  })
  return play(s('svg', { class: 'spark', viewBox: '0 0 100 32', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, line(old, 'var(--previous)'), line(values, color)), motion.on, WIPE, 900)
}
