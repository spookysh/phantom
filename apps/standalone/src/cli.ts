#!/usr/bin/env bun
import { CLI_HELP_TEXT, parseCliArgs, startStandaloneServer } from "./server.ts"

const main = async (): Promise<void> => {
  const { help, config } = parseCliArgs(process.argv.slice(2))
  if (help) {
    console.log(CLI_HELP_TEXT)
    return
  }

  const running = await startStandaloneServer(config)
  console.log(
    `[spooky-phantom] listening on ${running.url} (admin: ${running.url}/ghost/, db: ${config.dbPath})`
  )

  const shutdown = async () => {
    await running.stop()
    process.exit(0)
  }
  process.on("SIGINT", () => void shutdown())
  process.on("SIGTERM", () => void shutdown())
}

main().catch((err) => {
  console.error(`[spooky-phantom] fatal:`, err instanceof Error ? err.message : err)
  process.exit(1)
})
