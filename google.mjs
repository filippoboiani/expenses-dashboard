// Reads the sheet from Google. The token can only read.
import { createSign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { TABS } from './docs/layout.js'

async function getJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(`Google answered ${res.status}: ${body.error_description ?? body.error?.message ?? res.statusText}`)
  }
  return body
}

async function accessToken(keyFile) {
  const key = JSON.parse(await readFile(keyFile, 'utf8'))
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const aud = 'https://oauth2.googleapis.com/token'
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud, iat: now, exp: now + 600,
  })}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url')
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}`,
  })
  return (await getJson(aud, { method: 'POST', body })).access_token
}

export async function fetchSheet({ sheetId, keyFile }) {
  const init = { headers: { authorization: `Bearer ${await accessToken(keyFile)}` } }
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}`
  const meta = await getJson(`${base}?fields=properties.title,sheets.properties.title`, init)
  const tabs = meta.sheets.map((s) => s.properties.title)
    .filter((t) => TABS.includes(t))
  const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' })
  for (const t of tabs) query.append('ranges', `'${t}'!A1:Z1000`)
  const { valueRanges } = await getJson(`${base}/values:batchGet?${query}`, init)
  return {
    title: meta.properties.title,
    syncedAt: new Date().toISOString(),
    ranges: Object.fromEntries(tabs.map((t, i) => [t, valueRanges[i].values ?? []])),
  }
}
