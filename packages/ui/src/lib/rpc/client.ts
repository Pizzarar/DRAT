// MOCK WORKAROUND: this client is wired to an in-memory mock (./mock.ts) with local types
// (./types.ts). Follow-up task UX-RPC-SWAP replaces it with @core-2's published RPC contract.
import { createMockRpc } from './mock';
import type {
  Account,
  Card,
  CardFactPatch,
  CategoryRule,
  Cents,
  DescribeRequest,
  DebtPlan,
  DebtPlanRequest,
  GoalPatch,
  GoalsSummary,
  HomeSummary,
  ImportFileRef,
  ImportResult,
  QueueAction,
  SpendingSummary,
  Transaction,
} from './types';

/** Wire method name for rpc.sources.describe (maps 1:1 in UX-RPC-SWAP). */
export const SOURCES_DESCRIBE_METHOD = 'sources.describe';

export interface RpcClient {
  sources: {
    /** Keyed `${kind}:${id}`. Unknown/deleted refs -> '<kind> (missing)'; never throws. */
    describe(req: DescribeRequest): Promise<Record<string, string>>;
  };
  createVault(passphrase: string): Promise<{ recoveryKey: string }>;
  unlock(passphrase: string): Promise<{ ok: boolean }>;
  /** Accepts real File objects from <input type=file> or plain {name} refs. */
  importStatements(files: ReadonlyArray<File | ImportFileRef>): Promise<ImportResult>;

  getHome(): Promise<HomeSummary>;
  getSpending(): Promise<SpendingSummary>;
  getDebtPlan(req: DebtPlanRequest): Promise<DebtPlan>;
  getGoals(): Promise<GoalsSummary>;
  getAccounts(): Promise<Account[]>;
  getCards(): Promise<Card[]>;
  getTransactions(month?: string): Promise<Transaction[]>;

  resolveQueueCard(cardId: string, action: QueueAction): Promise<void>;
  setTxnCategory(txnId: string, categoryId: string | null): Promise<void>;
  /** @import owns the real rule; mocked. Re-categorizes all of the merchant's txns. */
  setCategoryRule(rule: CategoryRule): Promise<void>;
  updateGoal(goalId: string, patch: GoalPatch): Promise<GoalsSummary>;
  /**
   * Save user-entered card facts (source 'user', SourceRef kind 'fact'); recomputes on next read.
   * Follow-up UX-RPC-SWAP wires setCardFact to @core-2's real RPC contract.
   */
  setCardFact(cardId: string, patch: CardFactPatch): Promise<void>;
  /**
   * Save user-entered baseline monthly extra payment (source 'user', SourceRef kind 'fact').
   * Follow-up UX-RPC-SWAP wires setExtraBudgetFact to @core-2's real RPC contract.
   */
  setExtraBudgetFact(amountCents: Cents): Promise<void>;
}

export const rpc: RpcClient = createMockRpc();
