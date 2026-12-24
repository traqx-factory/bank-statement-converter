# Bank statement converter

Turns MT940 and CAMT.053 bank files into a CSV for a spreadsheet or accounts software. It runs entirely in your browser, and your files are never uploaded.

**[Use it online](https://traqxsoftware.com/mt940-camt053-to-csv)**: free, with no account.

## What it does

- Reads MT940, MT942, CAMT.052, CAMT.053 and CAMT.054 files, on their own or inside a zip or gz.
- Adds every transaction to the opening balance and checks the answer against the bank's closing balance. If they differ, it shows the difference, and the CSV's name says the check failed.
- Tells you about lines it couldn't read, statements that may be missing, dates that don't exist, and transactions that seem to be in two files.
- Lets you choose the date style, the number style, and one amount column or two.
- Keeps amounts as whole numbers inside, so nothing is rounded.

## What it can't do

- It doesn't read PDF statements.
- Interim reports and payment notices often have no balances, so their totals can't be checked.
- It can't spot every double, so add each period only once.
- A matching total doesn't prove that every name and description is right. Look over a few rows.

## Run it yourself

There is nothing to build or install. Serve the folder with any web server, because browsers don't load these scripts from a double-clicked file:

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Once the page has loaded, it works with the internet switched off.

## The code

| File | What it does |
| --- | --- |
| `src/bank.js` | Reads the statements, checks them and makes the CSV rows |
| `src/xml.js` | A small, strict XML reader. It refuses damaged files |
| `src/files.js` | Text encodings, zip, gz and CSV |
| `src/bank-page.js`, `src/ui.js` | The page |
| `samples/` | Made-up statements |

It uses no outside libraries. `npm test` runs the tests and needs only Node 22 or later.

The page online runs the same reading and checking code. It also counts visits, and that someone opened a file. This copy counts nothing.

## Help

[Open an issue](https://github.com/traqx-factory/bank-statement-converter/issues). Please don't post real bank details there.

## Licence

[MIT](LICENSE), with no warranty. Built by [TRAQX Software](https://traqxsoftware.com) with help from AI tools.
