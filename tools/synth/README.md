# tools/synth — synthetic statement generator

Python >= 3.12, stdlib only, no network, never reads the clock. Seeded and fully deterministic:
two runs with the same seed are byte-identical (sorted JSON keys, `\n` newlines, ASCII, no timestamps).

```
python -I tools/synth --seed 1 --out fixtures/statements
python -m unittest discover -s tools/synth/tests     # or: pytest tools/synth
```

All data is fictional (banks, accounts, amounts, local businesses; national brand names appear only as payee text). Fixed anchor date `2026-12-01`;
13 monthly statements per account, Nov 2025 .. Nov 2026 (13 so the yearly bill hits twice).

## Accounts and files

| id  | type        | files |
|-----|-------------|-------|
| chk | checking    | `chk_YYYY-MM.ofx` OFX SGML 1.x (Nov 2025–May 2026), then `chk_YYYY-MM.csv` CSV dialect 2 (Jun–Nov 2026); plus overlap file `chk_2026-02-15_2026-03-15.ofx` (OFX XML 2.x) |
| sav | savings     | `sav_YYYY-MM.qfx` QFX (INTU.BID, Nov 2025–May 2026), then CSV dialect 1 |
| cca | credit card | OFX XML 2.x (even month index) / OFX SGML 1.x (odd), `CCACCTFROM` |
| ccb | credit card | CSV dialect 3 (all months), has the deferred-interest promo |

* OFX: `BANKACCTFROM`/`CCACCTFROM`, `DTSTART`/`DTEND`, `STMTTRN` (TRNTYPE, DTPOSTED, TRNAMT, FITID, NAME, MEMO),
  `LEDGERBAL`, `AVAILBAL`. DTPOSTED cycles through `YYYYMMDD`, `YYYYMMDD120000`, `YYYYMMDD120000.000`,
  `YYYYMMDD120000.000[-5:EST]` (EDT `-4:EDT` in summer). Times are always noon, so the date part is the date.
  NAME is the raw payee cut to 32 chars (as real banks do); truth `rawPayee` is the cut string. Card amounts: charges negative.
* CSV dialect 1: `Date,Description,Amount` — `MM/DD/YYYY`, signed (neg = outflow), no balance.
* CSV dialect 2: `Date,Description,Debit,Credit,Balance` — ISO dates, Debit/Credit are positive numbers, Balance is the running balance after the row.
* CSV dialect 3 (unknown header, exercises the mapping wizard): `Trans Date,Post Date,Merchant Name,Amt,Ref` —
  `MM/DD/YYYY`, **charges are POSITIVE** (needs invert; payments are negative), quoted fields with commas
  (`"ONLINE PAYMENT, THANK YOU"`), newest first, no balance. A txn belongs to the statement of its **Post Date**;
  truth `date` = Post Date.

## Categories (fixed vocabulary)

`groceries dining transport fuel utilities rent subscriptions shopping health entertainment travel insurance phone_internet fees income transfer debt_payment`

Transfer legs (chk<->sav) are `transfer`; both legs of a card payment are `debt_payment`; payroll and
savings interest are `income`.

## Payees look like real statement lines

Merchants are well-known national brands (`SAFEWAY #1234 SEATTLE WA`, `SHELL OIL 57444`, `NETFLIX.COM`,
`AMZN Mktp US*2K3L41`, `UBER *TRIP`, `CVS/PHARMACY #08812`, `SPOTIFY USA`, `VERIZON WRLS`...) plus local
businesses whose names carry the signal real ones usually do (`SQ *BLUE FERN CAFE`, `MAIN ST PIZZA`,
`RIVERSIDE DENTAL GROUP`, `NW NATURAL GAS`), with processor prefixes (`SQ *`, `TST*`, `PAYPAL *`),
store numbers, city/state tails, `*` refs and `POS DEBIT <pin>` noise (CSV-era checking only).
Formatting varies per format: OFX/QFX `NAME` is cut at 32 chars like real banks (the generator checks that the cut
never changes `merchantKey`), CSV descriptions are never cut, OFX-era checking has no `POS DEBIT` prefix.
A few local merchants are deliberately **unknown** (no category signal): `THE "GILDED" FORK`,
`PAYPAL *RAVENWOOD LLC`, `ARCHWAY TAX PREP` (14 of 762 txns, 1.8%; hard limit 5%).

## merchantKey rule used for truth

`merchantKey = merchant_key(rawPayee)` (`generate.merchant_key`), applied to the payee exactly as written in the
file (after OFX truncation). Steps, in order, on the lower-cased string:

1. drop a leading `POS DEBIT <4 digits>`, `SQ *`, `TST*`, `PAYPAL *`;
2. drop remaining `*ref` tails (`AMZN Mktp US*2K3L41` -> `amzn mktp us`, `UBER *TRIP` -> `uber`,
   `GOOGLE *GOOGLE ONE` -> `google one`);
3. drop `#<digits>` store numbers and any standalone digit run of 3+ digits (`57444`, `0042`, `5512`, ticket numbers);
4. drop apostrophes and a `.com/.net/.org` domain suffix; replace all other punctuation with a space
   (`CVS/PHARMACY` -> `cvs pharmacy`, `ATM FEE NON-NETWORK` -> `atm fee non network`);
5. collapse whitespace; drop a trailing known `CITY [ST]` (seattle, tacoma, portland, boise + wa/or/id).

Nothing else is stripped: words such as `GROUP`, `ANNUAL`, `AUTOPAY`, `INC`, `USA` stay in the key
(`riverside dental group`, `progressive insurance annual`, `puget sound energy autopay`). `merchant` is a display name
only (not derived from the key).

## defaultCategoryId

Each txn has `categoryId` (what *this user* truly files it under) and `defaultCategoryId` (what a reasonable
**generic** rule set, with no knowledge of this user, SHOULD return). They match for recognisable merchants and
payments/transfers/payroll. `defaultCategoryId` is `null` for unknown local merchants: a categorizer that predicts
no category for them is correct, and these are the merchants that exercise the "confirm + remember (always)" flow
(true category known only to the user). Score default rules against `defaultCategoryId`; score learned rules against
`categoryId`.

## Recurring truth: which series are listed

`truth.recurring` lists the *expected* series. Card-side counterparty legs of a `debt_payment` pair
(the `+` inflow on the card, e.g. `ONLINE PAYMENT, THANK YOU` on `ccb`, `PAYMENT THANK YOU` on `cca`) are **not**
series and are not in `recurring` or `decoys`; only the checking-side outflow (`payment to lumen card`) is. A
detector that emits the card-side leg as a series is wrong for scoring purposes (precision counts it).

## truth.json schema (`schemaVersion` 1)

All money = integer cents, signed from the account's perspective (negative = outflow / card charge; card balances negative when owed). Dates ISO `YYYY-MM-DD`.

```
{
 schemaVersion, seed, anchorDate, currency,
 categories: string[],
 accounts: [{ id, name, type: checking|savings|credit_card, maskedId, bankId|null,
              openingCents, closingCents,         // closing includes unreportedLedgerItems
              creditLimitCents|null, uniqueTxnCount }],   // expected unique txns after dedupe
 txns: [{ id, accountId, date, amountCents, rawPayee, memo, kind, merchantKey, merchant,
          categoryId, defaultCategoryId|null, fitid|null, files: string[], seriesId|null }],
   // id = "<account>-NNNN" (stable per seed). kind: purchase|fee|refund|income|interest|transfer|debt_payment
   // fitid only when the txn appears in an OFX/QFX file. files = every statement file containing it
   // (2+ for the overlap window). rawPayee = description exactly as written in the file(s).
   // memo is written to OFX files only.
 transferPairs: [{ id, kind: transfer|debt_payment, fromTxnId, toTxnId, dayOffset }],
   // from = outflow leg, to = inflow leg, amounts are exact opposites, dayOffset = to.date - from.date in [0,3]
 recurring: [{ id, merchantKey, merchant, accountId, cadence: weekly|biweekly|monthly|quarterly|yearly,
               kind: subscription|bill|income|debt_payment, categoryId,
               charges: [{ txnId, date, amountCents }],      // ascending; monthly amounts drift within +-10%
               typicalAmountCents, nextExpectedDate }],      // shape of RecurringSeries in PLAN_IMPORT_M1
 decoys: [{ merchantKey, accountId, reason }],       // near-misses that must NOT become a series
 duplicates: [{ accountId, date, amountCents, rawPayee, txnIds: [a, b] }],
   // legit same-day identical charges: BOTH must survive dedupe
 statements: [{ file, accountId, format: ofx-sgml|ofx-xml|qfx|csv-dialect1|csv-dialect2|csv-dialect3,
                kind: monthly|overlap, periodStart, periodEnd, openingCents, closingCents,
                closingInFile,   // false for dialect 1 and 3 (no balance column)
                txnCount, chainIndex /* 0-based among monthly, null for overlap */,
                reconciles, gapCents }],
   // reconcile rule: previous monthly statement's closing + sum(this file's txns) vs this closing.
   // gapCents = closing - (opening + sum); 0 except exactly one file: chk_2026-04.ofx, gap -1500.
   // chainIndex 0 has no previous statement (openingCents is given for convenience only).
   // `overlap` files repeat txns of the monthly files and are outside the chain.
 promos: [{ accountId, type: "deferred_interest", merchantKey, merchant, purchaseTxnId, principalCents,
            purchaseDate, promoEndDate, termMonths, aprBps, minMonthlyPaymentCents, payoffMonthlyCents, note }],
   // payoffMonthlyCents = principal / termMonths (what clears it before promoEndDate); minMonthlyPaymentCents =
   // the promo purchase's own required minimum (< payoff). The card's $160 statement payment is a separate,
   // whole-card minimum and is NOT the promo minimum.
 unreportedLedgerItems: [{ accountId, date, amountCents, rawPayee, reason }]  // why one statement doesn't reconcile
}
```

Expected unique-txn count per account = `accounts[].uniqueTxnCount` = number of `txns` with that `accountId`
(file rows sum to more because of the overlap file). Importing every file twice must add 0 rows the second time.
