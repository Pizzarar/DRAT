// Minimal ambient types for node:sqlite (Node ≥ 22.13; the workspace has no @types/node).
declare module 'node:sqlite' {
  export type SqlValue = null | number | bigint | string | Uint8Array;
  export interface StatementSync {
    run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...params: SqlValue[]): Record<string, SqlValue> | undefined;
    all(...params: SqlValue[]): Record<string, SqlValue>[];
  }
  export class DatabaseSync {
    constructor(path: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
    /** True while a transaction is open (Node ≥ 22.16). */
    readonly isTransaction: boolean;
  }
}
