export type SqlValue = string | number | null;

/** Statement-level access. Pass user-entered values through `params`, never inside `sql`. */
export interface SqlExecutor {
  /** Runs one or more fixed statements, such as schema SQL. */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  getFirst<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  getAll<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
}

export interface Database extends SqlExecutor {
  /**
   * Runs `work` atomically: everything commits, or everything rolls back and the error is rethrown.
   * Inside `work` use only the `tx` argument. Awaiting the outer database there would deadlock,
   * because its calls wait for this transaction to finish.
   */
  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

/**
 * Wraps a single connection with a queue, so a statement issued elsewhere while a transaction is
 * open waits for it instead of silently joining it (and being rolled back with it).
 */
export function createDatabase(connection: SqlExecutor): Database {
  let tail: Promise<unknown> = Promise.resolve();

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    // The caller handles failures; the queue only needs to know the work has finished.
    tail = result.catch(() => undefined);
    return result;
  }

  return {
    exec: (sql) => enqueue(() => connection.exec(sql)),
    run: (sql, params) => enqueue(() => connection.run(sql, params)),
    getFirst: <T>(sql: string, params?: SqlValue[]) => enqueue(() => connection.getFirst<T>(sql, params)),
    getAll: <T>(sql: string, params?: SqlValue[]) => enqueue(() => connection.getAll<T>(sql, params)),
    transaction: (work) =>
      enqueue(async () => {
        await connection.exec('BEGIN IMMEDIATE');
        try {
          const result = await work(connection);
          await connection.exec('COMMIT');
          return result;
        } catch (error) {
          // SQLite may already have rolled back by itself; the original error is the useful one.
          await connection.exec('ROLLBACK').catch(() => undefined);
          throw error;
        }
      }),
  };
}
