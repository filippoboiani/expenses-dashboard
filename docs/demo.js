// Invented data. Nothing here comes from a real household. Never put real expenses in this file.
import * as A from './analytics.js'
import { MONTHS, layout, serial, values } from './layout.js'
import { parseSheet } from './sheet.js'

// A fixed seed gives the same demo at each start.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Name, category, payer, paid for, amount. These return on day 1 of each month.
const RECURRING = [
  ['Rent', 'Rent & Charges', 'Alex', 'Both', 780],
  ['Internet', 'Rent & Charges', 'Sam', 'Both', 25],
  ['Mobile plan Alex', 'Rent & Charges', 'Alex', 'Alex', 9],
  ['Mobile plan Sam', 'Rent & Charges', 'Sam', 'Sam', 9],
  ['Movie streaming', 'Entertainment', 'Sam', 'Both', 12],
  ['Music streaming', 'Entertainment', 'Alex', 'Both', 8],
  ['Gym', 'Sport', 'Sam', 'Sam', 29],
]
// Category, purchases per month, lowest and highest amount, names.
const EVERYDAY = [
  ['Groceries', 7, 16, 58, ['Corner Market', 'Green Basket', 'City Supermarket', 'Farm Shop']],
  ['Restaurants & Bars', 5, 7, 44, ['Blue Door Café', 'Noodle House', 'Pizza Corner', 'Harbour Grill', 'Tapas Bar']],
  ['Transport', 4, 8, 42, ['Fuel', 'Train tickets', 'City parking', 'Bus pass']],
  ['Shopping', 2, 15, 75, ['Book shop', 'Clothes store', 'Electronics store']],
  ['Healthcare', 1, 12, 70, ['Pharmacy', 'Eye test']],
  ['Beauty', 1, 14, 40, ['Hairdresser', 'Cosmetics']],
  ['Gifts', 1, 12, 50, ['Birthday gift', 'Flowers']],
  ['Other', 1, 8, 45, ['Post office', 'Key copy', 'Donation']],
  ['Rent & Charges', 1, 45, 95, ['Electricity and gas']],
]
// Month, day, name, category, payer, paid for, amount.
const ONE_OFF = {
  2026: [
    [2, 14, 'Theatre tickets', 'Entertainment', 'Sam', 'Both', 64], [3, 9, 'Sofa', 'House', 'Alex', 'Both', 620],
    [4, 11, 'Flights to Lisbon', 'Holidays', 'Sam', 'Both', 236], [5, 20, 'Hotel in Lisbon', 'Holidays', 'Alex', 'Both', 410],
    [6, 6, 'Running shoes', 'Sport', 'Alex', 'Alex', 95], [8, 12, 'Mountain cabin', 'Holidays', 'Sam', 'Both', 540],
    [9, 17, 'Car service', 'Transport', 'Alex', 'Both', 330], [10, 8, 'Dentist', 'Healthcare', 'Sam', 'Sam', 340],
    [10, 22, 'Desk lamp', 'House', 'Sam', 'Both', 48], [10, 22, 'Desk lamp', 'House', 'Sam', 'Both', 48],
  ],
  2025: [
    [3, 15, 'Bookshelf', 'House', 'Alex', 'Both', 160], [7, 19, 'Camping week', 'Holidays', 'Alex', 'Both', 460],
    [9, 11, 'Car service', 'Transport', 'Alex', 'Both', 210], [11, 14, 'Winter coat', 'Shopping', 'Sam', 'Sam', 130],
  ],
}
// Label, category, then the yearly budgets.
const BUDGET = [
  ['Home and utilities', 'Rent & Charges', { 2025: 10800, 2026: 10900, 2027: 11000 }],
  ['Groceries', 'Groceries', { 2025: 2800, 2026: 3000, 2027: 3100 }],
  ['Restaurants & Bars', 'Restaurants & Bars', { 2025: 1300, 2026: 1300, 2027: 1100 }],
  ['Holidays', 'Holidays', { 2025: 800, 2026: 1000, 2027: 1200 }],
  ['Transport', 'Transport', { 2025: 1300, 2026: 1400, 2027: 1400 }],
  ['Shopping', 'Shopping', { 2025: 900, 2026: 900, 2027: 700 }],
  ['Health', 'Healthcare', { 2025: 500, 2026: 500, 2027: 700 }],
  ['Sport', 'Sport', { 2025: 400, 2026: 450, 2027: 450 }],
  ['Entertainment', 'Entertainment', { 2025: 300, 2026: 300, 2027: 350 }],
  ['Furniture', 'House', { 2025: 300, 2026: 600, 2027: 300 }],
  ['Beauty', 'Beauty', { 2025: 300, 2026: 300, 2027: 300 }],
  ['Gifts', 'Gifts', { 2025: 300, 2026: 300, 2027: 350 }],
  ['Other', 'Other', { 2025: 400, 2026: 400, 2027: 350 }],
  ['New bikes', null, { 2027: 1500 }],
]
const PAY = { 2025: [1080, 1390], 2026: [1120, 1450] } // Sam, Alex
const INCOME_PLAN = { 2025: 32000, 2026: 33500, 2027: 36500 }

const round = (n) => Math.round(n * 100) / 100

/** Builds the same cells as the template, so the demo uses the real parser. */
export function demoSheet(year, lastFullMonth, blankRows = 0) {
  const next = random(year)
  const row = (m, d, name, category, by, on, amount) => [serial(year, m, d), name, category, by, on, amount]
  const months = MONTHS.map((_, i) => {
    const m = i + 1
    const rows = RECURRING.map((r) => row(m, 1, ...r))
    if (m > lastFullMonth) return rows
    for (const [category, count, low, high, names] of EVERYDAY) {
      for (let n = 0; n < count; n++) {
        const both = next() < 0.8
        const by = next() < 0.16 ? 'Alex' : 'Sam'
        const amount = round((low + next() * (high - low)) * (year === 2025 ? 0.88 : 1))
        rows.push(row(m, 2 + Math.floor(next() * 26), names[Math.floor(next() * names.length)], category, by, both ? 'Both' : by, amount))
      }
    }
    for (const [month, ...rest] of ONE_OFF[year]) if (month === m) rows.push(row(m, ...rest))
    return rows.sort((a, b) => a[0] - b[0])
  })
  const [paySam, payAlex] = PAY[year]
  return layout({
    year, people: ['Alex', 'Sam'], share: 0.55, months, blankRows,
    // June and December bring an extra payment.
    income: MONTHS.map((_, i) => [...[payAlex, paySam].map((p) => ([5, 11].includes(i) ? round(p * 1.7) : p)), year === 2026 && i === 8 ? 250 : 0, 0]),
    budget: BUDGET.map(([label, category, b]) => [label, category ?? '', b[year] ?? '', b[year + 1] ?? '']),
    planned: [INCOME_PLAN[year], INCOME_PLAN[year + 1]],
  })
}

const raw = (year, lastFullMonth) => ({ title: `Demo ${year}`, syncedAt: new Date().toISOString(), ranges: values(demoSheet(year, lastFullMonth)) })

export function demoData() {
  const [now, previous] = [raw(2026, 11), raw(2025, 12)]
  const model = parseSheet(now)
  const dentist = model.transactions.find((t) => t.name === 'Dentist')
  const { items, goal } = A.playground(model, parseSheet(previous), Array.from({ length: 11 }, (_, i) => i + 1))
  const plan = (id, name, change) => ({
    id, name, year: 2027, goal, savedAt: now.syncedAt,
    items: items.map((i) => ({ id: i.id, name: i.name, income: i.income, added: i.added, amount: change[i.id] ?? i.budget })),
  })
  const key = (name) => A.recurring(model).find((r) => r.name === name).key
  const planning = {
    active: 'careful',
    plans: [plan('careful', 'Careful year', { 'Restaurants & Bars': 1500, Shopping: 900, Holidays: 900, 'new-New bikes': 900 }), plan('trip', 'Big trip', { Holidays: 3000, 'new-New bikes': 0, 'Restaurants & Bars': 1300 })],
    balances: { 2026: 2400, 2027: 1500, savings: 6000 },
    events: [{ id: 'bikes', name: 'New bikes', year: 2027, start: 4, once: 900, monthly: 0, lost: 0, months: 0, replaces: 'new-New bikes' }, { id: 'course', name: 'Evening course', year: 2027, start: 9, once: 120, monthly: 60, lost: 150, months: 3, replaces: null }],
    contracts: { [key('Gym')]: { end: '2027-06' }, [key('Internet')]: { review: '2027-01-15' } },
    tax: { dentist: true },
  }
  return { raw: now, previous, planning, annotations: { [dentist.id]: { note: 'The insurance pays back 50%.', labels: ['reimbursable', 'exceptional'], dismissed: false } } }
}
