// The browser-only version. It answers the same calls as the local server and keeps all data in this browser.
import { demoData } from './demo.js'
import { annotate, cleanPlanning, modelsOf, pickYears } from './store.js'

const OWN = 'expenses-dashboard:own'
const DEMO = 'expenses-dashboard:demo'
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }

export async function browserApi(path, body) {
  // "?demo" always shows the demo, also when this browser holds other data.
  const own = new URLSearchParams(location.search).has('demo') ? null : read(OWN)
  const [key, saved] = own ? [OWN, own] : [DEMO, { ...demoData(), ...read(DEMO) }]
  const save = (change) => {
    // The demo sheets come from the code, so save only the changes.
    const { raw, previous, ...changes } = { ...saved, ...change }
    try { localStorage.setItem(key, JSON.stringify(own ? { raw, previous, ...changes } : changes)) } catch { throw new Error('This browser cannot save the change. Its storage is full or blocked.') }
  }
  if (path === '/api/annotations') {
    const annotations = annotate(saved.annotations, body)
    save({ annotations })
    return annotations
  }
  if (path === '/api/planning') {
    save({ planning: cleanPlanning(body) })
    return { ok: true }
  }
  if (path === '/api/import') {
    const old = read(OWN)
    const next = { annotations: old?.annotations ?? {}, planning: old?.planning ?? {}, ...pickYears(body.sheets) }
    try { localStorage.setItem(OWN, JSON.stringify(next)) } catch { throw new Error('The file is too large for the storage of this browser') }
    return { ...modelsOf(next), annotations: next.annotations, planning: next.planning, demo: false, hosted: true, canSync: false }
  }
  if (path === '/api/reset') {
    for (const k of Object.keys(localStorage)) if (k.startsWith('expenses-dashboard:')) localStorage.removeItem(k)
    return browserApi('/api/data')
  }
  return { ...modelsOf(saved), annotations: saved.annotations, planning: saved.planning, demo: !own, hosted: true, canSync: false }
}
