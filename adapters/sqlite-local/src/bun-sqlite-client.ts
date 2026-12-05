import { Database, type SQLQueryBindings } from "bun:sqlite"
import { Effect, Layer, Semaphore, Stream } from "effect"
import { Reactivity } from "effect/reactivity"
import { SqlClient, SqlConnection, SqlError, Statement } from "effect/sql"

export interface BunSqliteClientConfig {
  readonly filename: string
  readonly readonly?: boolean
  readonly create?: boolean
  readonly enableWal?: boolean
  readonly busyTimeoutMs?: number
}

function normalizeParams(params: ReadonlyArray<unknown>): Array<SQLQueryBindings> {
  return params.map((p) => {
    if (p === undefined || p === null) return null
    if (typeof p === "boolean") return p ? 1 : 0
    if (
      typeof p === "string" ||
      typeof p === "number" ||
      typeof p === "bigint" ||
      p instanceof Uint8Array
    ) {
      return p
    }
    if (p instanceof Date) return p.toISOString()
    return JSON.stringify(p)
  })
}

function toSqlError(cause: unknown, operation: string): SqlError.SqlError {
  return new SqlError.SqlError({
    reason: SqlError.classifySqliteError(cause, { operation })
  })
}

function isRowReturningSql(sql: string): boolean {
  const trimmed = sql.trimStart().toUpperCase()
  return (
    trimmed.startsWith("SELECT") ||
    trimmed.startsWith("WITH") ||
    trimmed.startsWith("PRAGMA") ||
    trimmed.startsWith("EXPLAIN") ||
    /\bRETURNING\b/i.test(sql)
  )
}

function makeBunSqliteConnection(db: Database): SqlConnection.Connection {
  const execRows = (
    sql: string,
    params: ReadonlyArray<unknown>,
    transformRows: (<A extends object>(rows: ReadonlyArray<A>) => ReadonlyArray<A>) | undefined,
    prepared: boolean
  ): Effect.Effect<ReadonlyArray<any>, SqlError.SqlError> =>
    Effect.try({
      try: () => {
        const bound = normalizeParams(params)
        if (bound.length === 0 && !isRowReturningSql(sql)) {
          db.exec(sql)
          return []
        }
        const stmt = prepared ? db.query<Record<string, unknown>>(sql) : db.prepare<Record<string, unknown>>(sql)
        try {
          if (isRowReturningSql(sql)) {
            const rows = stmt.all(...bound)
            return transformRows ? transformRows(rows) : rows
          }
          stmt.run(...bound)
          return []
        } finally {
          if (!prepared) stmt.finalize()
        }
      },
      catch: (err) => toSqlError(err, prepared ? "execute" : "executeUnprepared")
    })

  const execValues = (
    sql: string,
    params: ReadonlyArray<unknown>,
    prepared: boolean
  ): Effect.Effect<ReadonlyArray<ReadonlyArray<unknown>>, SqlError.SqlError> =>
    Effect.try({
      try: () => {
        const bound = normalizeParams(params)
        const stmt = prepared ? db.query(sql) : db.prepare(sql)
        try {
          if (isRowReturningSql(sql)) {
            return stmt.values(...bound)
          }
          stmt.run(...bound)
          return []
        } finally {
          if (!prepared) stmt.finalize()
        }
      },
      catch: (err) => toSqlError(err, prepared ? "executeValues" : "executeValuesUnprepared")
    })

  return {
    execute: (sql, params, transformRows) => execRows(sql, params, transformRows, true),
    executeUnprepared: (sql, params, transformRows) => execRows(sql, params, transformRows, false),
    executeRaw: (sql, params) => execRows(sql, params, undefined, true),
    executeValues: (sql, params) => execValues(sql, params, true),
    executeValuesUnprepared: (sql, params) => execValues(sql, params, false),
    executeStream: (sql, params, transformRows) =>
      Stream.unwrap(
        execRows(sql, params, transformRows, true).pipe(Effect.map((rows) => Stream.fromIterable(rows)))
      ),
    executeBatch: (statements) =>
      Effect.try({
        try: () => {
          const results: Array<ReadonlyArray<any>> = []
          for (const [sql, params] of statements) {
            const bound = normalizeParams(params)
            const stmt = db.query<Record<string, unknown>>(sql)
            if (isRowReturningSql(sql)) {
              results.push(stmt.all(...bound))
            } else {
              stmt.run(...bound)
              results.push([])
            }
          }
          return results
        },
        catch: (err) => toSqlError(err, "executeBatch")
      })
  }
}

/**
 * Opens a `bun:sqlite` database and exposes a canonical Effect v4 `SqlClient.SqlClient`
 * with semaphore-serialized single-connection transactions, savepoints, WAL mode, and `Reactivity`.
 */
export function makeBunSqliteClientEffect(
  config: BunSqliteClientConfig
): Effect.Effect<SqlClient.SqlClient, SqlError.SqlError, Reactivity.Reactivity> {
  return Effect.gen(function* () {
    const db = yield* Effect.try({
      try: () => {
        const instance = new Database(config.filename, {
          create: config.create ?? !config.readonly,
          readonly: config.readonly ?? false
        })
        if (!config.readonly) {
          if ((config.enableWal ?? true) && config.filename !== ":memory:") {
            instance.exec("PRAGMA journal_mode = WAL;")
          }
          instance.exec(`PRAGMA busy_timeout = ${config.busyTimeoutMs ?? 5000};`)
        }
        instance.exec("PRAGMA foreign_keys = ON;")
        return instance
      },
      catch: (err) => toSqlError(err, "open")
    })

    const connection = makeBunSqliteConnection(db)
    const semaphore = Semaphore.makeUnsafe(1)
    const acquirers = SqlClient.makeSqliteAcquirers({
      connection: Effect.succeed(connection),
      semaphore,
      isTransaction: () => db.inTransaction
    })

    return yield* SqlClient.make({
      acquirer: acquirers.acquirer,
      borrower: acquirers.borrower,
      transactionAcquirer: acquirers.transactionAcquirer,
      onCommitFailure: acquirers.onCommitFailure,
      isTransaction: acquirers.isTransaction,
      compiler: Statement.makeCompilerSqlite(),
      driver: "sqlite-bun",
      spanAttributes: [
        ["db.system", "sqlite"],
        ["db.name", config.filename]
      ]
    })
  })
}

/**
 * Provides a scoped `SqlClient.SqlClient` backed by `bun:sqlite` (including `Reactivity.layer`).
 */
export function makeBunSqliteClientLayer(
  config: BunSqliteClientConfig
): Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> {
  return Layer.effect(SqlClient.SqlClient, makeBunSqliteClientEffect(config)).pipe(
    Layer.provide(Reactivity.layer)
  )
}
