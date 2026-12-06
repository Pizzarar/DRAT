# @clearpath/importer

Platform-free statement parsing (OFX/QFX, CSV profiles), merchant normalization, and on-read transaction categorization.

## Categorization & `Resolved` shapes

`categoryOf(txn, ctx)` derives a transaction's category on read with precedence:

1. **Per-transaction override**: `userSet(categoryId, { from: [{ kind: 'override', id: overrideId }] })`
2. **Learned "always" rule** (matched by normalized `merchantKey`): `derived(categoryId, 'always <merchantKey>', [], { from: [{ kind: 'override', id: ruleId }, { kind: 'txn', id: txnId }] })` (the `txn` ref is omitted if `txn.id` is absent)
3. **Default rule** (`rules/default.json`): `derived(categoryId, 'rule <ruleId>: <pattern>', [], { from: [{ kind: 'txn', id: txnId }] })`
4. **Unmatched**: `derived(null, 'no rule matched', [])`
