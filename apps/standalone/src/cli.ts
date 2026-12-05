#!/usr/bin/env bun
import { CLI_HELP_TEXT, parseCliArgs, startStandaloneServer } from "./server.ts"

const main = async (): Promise<void> => {
  const { help, config } = parseCliArgs(process.argv.slice(2))
  if (help) {
    console.log(CLI_HELP_TEXT)
    return
  }

  const running = await startStandaloneServer(config)
  const adminPath = config.engine === "kage" ? "/ghost/" : "/wp-admin/"
  console.log(
    `[spooky-cms] engine=${config.engine} listening on ${running.url} (admin: ${running.url}${adminPath}, db: ${config.dbPath})`
  )

  const shutdown = async () => {
    await running.stop()
    process.exit(0)
  }
  process.on("SIGINT", () => void shutdown())
  process.on("SIGTERM", () => void shutdown())
}

main().catch((err) => {
  console.error(`[spooky-cms] fatal:`, err instanceof Error ? err.message : err)
  process.exit(1)
})
