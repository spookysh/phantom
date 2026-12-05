declare module "bun:sqlite" {
  export type SQLQueryBindings =
    | string
    | bigint
    | Uint8Array
    | number
    | boolean
    | null
    | Record<string, unknown>

  export interface Statement<ReturnType = unknown, ParamsType extends ReadonlyArray<SQLQueryBindings> = ReadonlyArray<SQLQueryBindings>> {
    all(...params: ParamsType): Array<ReturnType>
    get(...params: ParamsType): ReturnType | null
    run(...params: ParamsType): { readonly changes: number; readonly lastInsertRowid: number | bigint }
    values(...params: ParamsType): Array<Array<unknown>>
    finalize(): void
  }

  export class Database {
    readonly filename: string
    readonly inTransaction: boolean
    constructor(
      filename?: string,
      options?: number | { readonly readonly?: boolean; readonly create?: boolean; readonly readwrite?: boolean; readonly strict?: boolean }
    )
    query<ReturnType = Record<string, unknown>, ParamsType extends ReadonlyArray<SQLQueryBindings> = ReadonlyArray<SQLQueryBindings>>(
      sql: string
    ): Statement<ReturnType, ParamsType>
    prepare<ReturnType = Record<string, unknown>, ParamsType extends ReadonlyArray<SQLQueryBindings> = ReadonlyArray<SQLQueryBindings>>(
      sql: string
    ): Statement<ReturnType, ParamsType>
    exec(sql: string): void
    run(sql: string, ...params: ReadonlyArray<SQLQueryBindings>): { readonly changes: number; readonly lastInsertRowid: number | bigint }
    close(throwOnError?: boolean): void
  }
}
