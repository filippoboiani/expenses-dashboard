// Writes the .xlsx files in docs/: the empty template and a filled example. Run: npm run template
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { demoSheet } from '../docs/demo.js'
import { CATEGORIES, MONTHS, layout, serial } from '../docs/layout.js'

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const col = (i) => String.fromCharCode(65 + i)
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

// Cell styles. The order is the index in styles.xml.
const [PLAIN, HEADER, DATE, MONEY, PERCENT, TITLE, FORMULA, INPUT, INPUT_PERCENT] = Array.from({ length: 9 }, (_, i) => i)
const STYLES = `${HEAD}<styleSheet ${MAIN}>
<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="&quot;€&quot;#,##0.00"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="14"/><name val="Arial"/></font><font><sz val="11"/><color rgb="FF5B6478"/><name val="Arial"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2348C7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF4D6"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">${[[0, 0, 0], [0, 1, 2], [164, 0, 0], [165, 0, 0], [9, 0, 0], [0, 2, 0], [165, 3, 0], [0, 0, 3], [9, 0, 3]].map(([n, f, b]) => `<xf numFmtId="${n}" fontId="${f}" fillId="${b}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

function style(tab, r, c) {
  if (tab === 'Setup') return r === 0 ? HEADER : c === 1 && r === 4 ? INPUT_PERCENT : c === 1 && r < 4 ? INPUT : PLAIN
  if (MONTHS.includes(tab)) return r === 0 ? TITLE : r === 2 ? HEADER : r < 3 ? PLAIN : c === 0 ? DATE : c === 7 ? MONEY : c > 4 ? FORMULA : PLAIN
  if (r === 0) return HEADER
  return c > (tab === 'Budget' ? 1 : 0) ? (tab === 'Dashboard' ? FORMULA : MONEY) : PLAIN
}

const WIDTHS = { Setup: [36, 16, 4, 22, 4, 14], Income: [12, 14, 14, 16, 18], Budget: [30, 22, 14, 14], Dashboard: [14, 14, 14, 14], month: [13, 32, 22, 12, 12, 14, 14, 14] }
const list = (range, cells) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${cells}"><formula1>${range}</formula1></dataValidation>`

function sheetXml(tab, rows, active) {
  const month = MONTHS.includes(tab)
  const cell = (value, r, c) => {
    const at = `r="${col(c)}${r + 1}" s="${style(tab, r, c)}"`
    const { f, v } = value !== null && typeof value === 'object' ? value : { v: value }
    if (f === undefined && (v === '' || v === undefined || v === null)) return style(tab, r, c) ? `<c ${at}/>` : ''
    const formula = f === undefined ? '' : `<f>${xml(f)}</f>`
    if (typeof v === 'number') return `<c ${at}>${formula}<v>${v}</v></c>`
    return f === undefined ? `<c ${at} t="inlineStr"><is><t>${xml(v)}</t></is></c>` : `<c ${at} t="str">${formula}<v>${xml(v)}</v></c>`
  }
  const frozen = month ? 3 : tab === 'Setup' ? 0 : 1
  const rules = month ? [list('Setup!$D$2:$D$21', 'C4:C1000'), list('Setup!$B$3:$B$4', 'D4:D1000'), list('Setup!$F$2:$F$4', 'E4:E1000')] : tab === 'Budget' ? [list('Setup!$D$2:$D$21', 'B4:B200')] : []
  return `${HEAD}<worksheet ${MAIN}><sheetViews><sheetView workbookViewId="0"${active ? ' tabSelected="1"' : ''}>${frozen ? `<pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${(WIDTHS[month ? 'month' : tab]).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData>` +
    `${rules.length ? `<dataValidations count="${rules.length}">${rules.join('')}</dataValidations>` : ''}</worksheet>`
}

/** A zip with fixed dates, so the same content gives the same file. */
function zip(files) {
  const parts = []
  const index = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path)
    const body = Buffer.from(content)
    const packed = deflateRawSync(body)
    const head = Buffer.alloc(26)
    head.writeUInt16LE(20, 0); head.writeUInt16LE(8, 4); head.writeUInt16LE(0x21, 8)
    head.writeUInt32LE(crc32(body), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(body.length, 18); head.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04'), head, name, packed)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    index.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), head, tail, name)
    offset += 30 + name.length + packed.length
  }
  const directory = Buffer.concat(index)
  const end = Buffer.alloc(18)
  const count = Object.keys(files).length
  end.writeUInt16LE(count, 4); end.writeUInt16LE(count, 6); end.writeUInt32LE(directory.length, 8); end.writeUInt32LE(offset, 12)
  return Buffer.concat([...parts, directory, Buffer.from('PK\x05\x06'), end])
}

export function workbook(tabs) {
  const names = Object.keys(tabs)
  return zip({
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook ${MAIN} xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(names.map((n, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(n, tabs[n], i === 0)])),
  })
}

export function template(year) {
  const tabs = layout({
    year, people: ['Alex', 'Sam'], share: 0.5, blankRows: 300,
    // Four sample rows show how to write an expense.
    months: MONTHS.map((_, i) => (i ? [] : [
      [serial(year, 1, 1), 'Rent (sample, delete this row)', 'Rent & Charges', 'Alex', 'Both', 700],
      [serial(year, 1, 3), 'Supermarket (sample)', 'Groceries', 'Sam', 'Both', 45.5],
      [serial(year, 1, 5), 'Pharmacy (sample)', 'Healthcare', 'Sam', 'Sam', 12],
      [serial(year, 1, 9), 'Running shoes (sample)', 'Sport', 'Alex', 'Alex', 80]])),
    income: MONTHS.map(() => ['', '', '', '']),
    budget: [...CATEGORIES.map((c) => [c, c, '', '']), ['New cost without a category (sample)', '', '', '']],
    planned: ['', ''],
  })
  const notes = [
    [7, 'How to use this sheet'],
    [8, '1. Change the yellow cells: year, names and split.'],
    [9, '2. Write the money that you receive in Income.'],
    [10, '3. Write the yearly budgets in Budget. For next year, use the last column.'],
    [11, '4. Write each expense in its month tab. The two share columns fill in automatically.'],
    [12, '5. Do not change Dashboard. It calculates the totals.'],
    [14, 'You can add categories in column D. Keep "Rent & Charges",'],
    [15, '"Groceries", "Healthcare" and "Transport": the app uses these names.'],
  ]
  for (const [row, text] of notes) tabs.Setup[row][0] = text
  return tabs
}

if (process.argv[1] === import.meta.filename) {
  const docs = join(import.meta.dirname, '../docs')
  await writeFile(join(docs, 'expenses-template.xlsx'), workbook(template(2027)))
  await writeFile(join(docs, 'example-2026.xlsx'), workbook(demoSheet(2026, 11, 50)))
  for (const f of ['expenses-template.xlsx', 'example-2026.xlsx']) console.log(f, (await readFile(join(docs, f))).length, 'bytes')
}
