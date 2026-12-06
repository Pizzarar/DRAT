import {
  derived,
  userSet,
  type Resolved,
  type SourceRef,
} from '@clearpath/contract';
import defaultRulesJson from '../rules/default.json' with { type: 'json' };
import { uuidv7 } from './id.js';
import { normalizeMerchant } from './merchant.js';

export interface CategoryOverride {
  id: string;
  txnId: string;
  categoryId: string;
}

export interface LearnedRule {
  id: string;
  merchantKey: string;
  categoryId: string;
}

export interface DefaultRule {
  id: string;
  pattern: string;
  categoryId: string;
}

export interface CategorizeContext {
  overrides?: readonly CategoryOverride[];
  learnedRules?: readonly LearnedRule[];
  defaultRules?: readonly DefaultRule[];
}

export interface CategorizableTxn {
  id?: string;
  payee: string;
  memo?: string;
  merchantKey?: string;
}

export interface ConfirmCategoryOptions {
  always?: boolean;
  idGenerator?: () => string;
}

export interface ConfirmCategoryResult {
  override: CategoryOverride;
  learnedRule?: LearnedRule;
}

// RULE POLICY (rules/default.json has no comments): when unsure, return null (Uncategorized, shown in review) rather than a confident guess; a wrong category is worse than none, and a learned 'always' rule fixes null cleanly. Never add broad patterns to claw back accuracy.
export const DEFAULT_RULES: readonly DefaultRule[] =
  defaultRulesJson as DefaultRule[];

const regexCache = new Map<string, RegExp>();

function compilePattern(pattern: string): RegExp {
  let compiled = regexCache.get(pattern);
  if (compiled === undefined) {
    compiled = new RegExp(pattern, 'i');
    regexCache.set(pattern, compiled);
  }
  return compiled;
}

/**
 * Derives the category for a transaction on read (nothing stored).
 *
 * Precedence:
 * 1. User override for `txn.id` -> `userSet(categoryId, { from: [{ kind: 'override', id }] })`
 * 2. Learned "always" rule for `merchantKey` -> `derived(categoryId, 'always <merchantKey>', [], { from: [{ kind: 'override', id: ruleId }, { kind: 'txn', id: txnId }] })`
 * 3. First matching default rule -> `derived(categoryId, 'rule <ruleId>: <pattern>', [], { from: [{ kind: 'txn', id: txnId }] })`
 * 4. None matched -> `derived(null, 'no rule matched', [])`
 */
export function categoryOf(
  txn: CategorizableTxn,
  ctx: CategorizeContext = {},
): Resolved<string | null> {
  const overrides = ctx.overrides ?? [];
  if (txn.id !== undefined) {
    for (let i = overrides.length - 1; i >= 0; i -= 1) {
      const ov = overrides[i]!;
      if (ov.txnId === txn.id) {
        return userSet<string | null>(ov.categoryId, {
          from: [{ kind: 'override', id: ov.id }],
        });
      }
    }
  }

  const merchantKey =
    txn.merchantKey ?? normalizeMerchant(txn.payee, txn.memo).merchantKey;

  const learnedRules = ctx.learnedRules ?? [];
  if (merchantKey.length > 0) {
    for (let i = learnedRules.length - 1; i >= 0; i -= 1) {
      const rule = learnedRules[i]!;
      if (rule.merchantKey === merchantKey) {
        // Learned-rule Resolved shape: derived with formula `always <merchantKey>`
        // and `from: [{ kind: 'override', id: ruleId }, { kind: 'txn', id: txnId }]`
        // (omitting the txn ref when txn.id is absent).
        const from: SourceRef[] = [{ kind: 'override', id: rule.id }];
        if (txn.id !== undefined) {
          from.push({ kind: 'txn', id: txn.id });
        }
        return derived<string | null>(
          rule.categoryId,
          `always ${merchantKey}`,
          [],
          { from },
        );
      }
    }
  }

  const defaultRules = ctx.defaultRules ?? DEFAULT_RULES;
  const target = merchantKey.length > 0 ? merchantKey : txn.payee;
  if (target.length > 0) {
    for (const rule of defaultRules) {
      if (compilePattern(rule.pattern).test(target)) {
        const formula = `rule ${rule.id}: ${rule.pattern}`;
        if (txn.id !== undefined) {
          return derived<string | null>(rule.categoryId, formula, [], {
            from: [{ kind: 'txn', id: txn.id }],
          });
        }
        return derived<string | null>(rule.categoryId, formula, []);
      }
    }
  }

  return derived<string | null>(null, 'no rule matched', []);
}

/**
 * Produces a `CategoryOverride` for a transaction and, when `always: true`,
 * also produces a `LearnedRule` for the transaction's normalized `merchantKey`.
 * Pure: caller decides whether/where to persist the returned records.
 */
export function confirmCategory(
  txn: CategorizableTxn & { id: string },
  categoryId: string,
  options: ConfirmCategoryOptions = {},
): ConfirmCategoryResult {
  const genId = options.idGenerator ?? uuidv7;
  const override: CategoryOverride = {
    id: genId(),
    txnId: txn.id,
    categoryId,
  };

  if (options.always) {
    const merchantKey =
      txn.merchantKey ?? normalizeMerchant(txn.payee, txn.memo).merchantKey;
    const learnedRule: LearnedRule = {
      id: genId(),
      merchantKey,
      categoryId,
    };
    return { override, learnedRule };
  }

  return { override };
}
