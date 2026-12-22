# Expenses dashboard

A private dashboard for the income, expenses and budget of a household of two people. It reads one spreadsheet per year. It has no dependencies, no account and no tracking.

**[Try the demo](https://filippoboiani.github.io/expenses-dashboard/)** with invented data.

- See where the money goes, per month, day, category and person.
- Compare each figure with the year before.
- See who owes whom.
- Plan next year: sliders, saved plans, cash flow per month and life events.
- Mark exceptional expenses, so they do not change the plan for next year.
- Find duplicates, wrong categories and price increases.

## Use it with your own data

You can do this without an installation.

1. [Copy the Google Sheets template](https://docs.google.com/spreadsheets/d/15P62gqOIYa8KRgPvPM_SpZG-qSteVM2VCAxch6QYWPY/copy) to your Google Drive. The copy is private.
2. For Excel, download the [.xlsx template](https://filippoboiani.github.io/expenses-dashboard/expenses-template.xlsx) instead.
3. Fill in the tabs in the table below.
4. In Google Sheets, select **File > Download > Microsoft Excel (.xlsx)**.
5. Open the [demo page](https://filippoboiani.github.io/expenses-dashboard/), select **Use my own sheet** and open the file. Add the file of the year before to compare two years.

The page reads the file in your browser and keeps the data there. It sends your figures nowhere. Select **Change data > Remove my data** to delete them.

| Tab | What you write |
|---|---|
| Setup | The year, the two names, and the first person's part of shared costs. You can add categories. |
| Income | The money that you receive each month. |
| Budget | One line per yearly budget, with its category. The last column is next year. A line without a category is a new cost. |
| Jan to Dec | One row per expense. The two share columns fill in automatically. |
| Dashboard | Nothing. It calculates totals, and the app compares its own totals with them. |

## Run it on your computer

1. Install [Node](https://nodejs.org) 22.9 or later.
2. Download this repository and open a terminal in its folder.
3. Run `npm start` and open http://localhost:4310.
4. Select **Add data** and open your .xlsx file.

The data stays in the `data/` folder, and Git ignores it. The demo is at http://localhost:4310/?demo.

## Sync with Google Sheets (optional)

With a read-only Google key, the app updates each time you open it.

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the Google Sheets API.
2. Create a service account without roles. Create a JSON key for it.
3. Save the key as `~/.config/expenses-dashboard/service-account.json`. Run `chmod 600` on it. Never share or commit this file.
4. Share your sheet with the email of the service account, as Viewer.
5. Copy `.env.example` to `.env` and set `SHEET_ID`. Set `SHEET_ID_PREVIOUS` for the year before.
6. Restart the app.

## Good to know

- The app never writes to the sheet. The Google token can only read.
- The local server listens on 127.0.0.1 only.
- A month counts in the averages when it has ended and has expenses after day 1.
- An expense with the label "exceptional" will probably not return. The plan for next year leaves it out. The figures of this year keep it.
- Totals follow the month tab, not the date.
- Amounts are in euros.
- Keep the category names "Rent & Charges", "Groceries", "Healthcare" and "Transport". Some calculations use them.
- "Tax credit" uses an Italian rule: 19% of healthcare costs above €129.11 per person (2025 tax year). It is an estimate, not tax advice.
- For a new year, make a new copy of the template. Open the two files together.

## Files

| File | Purpose |
|---|---|
| `docs/` | The app. GitHub Pages serves this folder. |
| `docs/layout.js` | The layout of the sheet |
| `docs/sheet.js`, `docs/xlsx.js` | Sheet and .xlsx reading |
| `docs/analytics.js`, `docs/decisions.js` | All calculations |
| `docs/browser.js`, `docs/store.js` | Storage in the browser, and the shared rules for saved data |
| `docs/demo.js` | Invented data |
| `server.mjs`, `google.mjs` | Local server and Google sync |
| `scripts/template.mjs` | Writes the two .xlsx files: `npm run template`. After a change, update the Google Sheets template too. |

Run `npm test` after a change.

## License

[MIT](LICENSE)
