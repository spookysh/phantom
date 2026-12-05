declare module "bun:sqlite" {
  export type SQLQueryBindings =
    | string
    | number
    | bigint
    | boolean
    | Uint8Array
    | ArrayBufferView
    | null

  export interface SqliteStatement<R = Record<string, unknown>> {
    all(...params: ReadonlyArray<unknown>): Array<R>
    values(...params: ReadonlyArray<unknown>): Array<Array<unknown>>
    run(...params: ReadonlyArray<unknown>): { readonly changes: number; readonly lastInsertRowid: number | bigint }
    get(...params: ReadonlyArray<unknown>): R | null
    finalize(): void
  }

  export class Database {
    constructor(
      filename?: string,
      options?: { readonly create?: boolean; readonly readonly?: boolean; readonly strict?: boolean }
    )
    readonly inTransaction: boolean
    query<R = Record<string, unknown>, P = unknown>(sql: string): SqliteStatement<R>
    prepare<R = Record<string, unknown>, P = unknown>(sql: string): SqliteStatement<R>
    run(sql: string, ...params: ReadonlyArray<unknown>): { readonly changes: number; readonly lastInsertRowid: number | bigint }
    exec(sql: string): void
    close(throwOnError?: boolean): void
  }
}

interface BunServer {
  readonly port: number
  readonly hostname: string
  readonly url: URL
  stop(closeActiveConnections?: boolean): void
}

declare const Bun:
  | {
      readonly serve: (options: {
        readonly port: number
        readonly hostname?: string
        readonly fetch: (request: Request) => Response | Promise<Response>
      }) => BunServer
    }
  | undefined
