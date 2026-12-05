#!/usr/bin/env bun
import { readdirSync, readFileSync, statSync } from "node:fs"
import { basename, extname, join, relative, resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "..")

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "dist",
  ".turbo",
  ".cache"
])

const IGNORED_FILES = new Set([
  "scripts/verify-zero-cloud-leak.ts",
  "AGENTS.md",
  "pnpm-lock.yaml",
  "Cargo.lock"
])

const BINARY_EXTS = new Set([
  ".wasm",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".zip",
  ".gz",
  ".tar",
  ".db",
  ".sqlite",
  ".sqlite3",
  ".pdf"
])

const FORBIDDEN_FILENAMES = new Set([
  "wrangler.toml",
  "wrangler.json",
  "wrangler.jsonc",
  ".dev.vars"
])

interface PatternRule {
  readonly label: string
  readonly regex: RegExp
}

const CLOUD_PACKAGE_AND_TYPE_RULES: ReadonlyArray<PatternRule> = [
  { label: "@cloudflare/*", regex: /@cloudflare\/[a-z0-9._-]+/i },
  { label: "wrangler", regex: /\bwrangler\b/i },
  { label: "@effect/sql-sqlite-do", regex: /@effect\/sql-sqlite-do/i },
  { label: "@effect/sql-d1", regex: /@effect\/sql-d1/i },
  { label: "cloudflare:workers", regex: /cloudflare:workers/i },
  { label: "DurableObject", regex: /\bDurableObject\b/ },
  { label: "DurableObjectNamespace", regex: /\bDurableObjectNamespace\b/ },
  { label: "DurableObjectState", regex: /\bDurableObjectState\b/ },
  { label: "DurableObjectStorage", regex: /\bDurableObjectStorage\b/ },
  { label: "R2Bucket", regex: /\bR2Bucket\b/ },
  { label: "KVNamespace", regex: /\bKVNamespace\b/ },
  { label: "D1Database", regex: /\bD1Database\b/ },
  { label: "AnalyticsEngineDataset", regex: /\bAnalyticsEngineDataset\b/ },
  { label: "Fetcher", regex: /\bFetcher\b/ },
  { label: "ExecutionContext", regex: /\bExecutionContext\b/ }
]

const PROPRIETARY_TOKEN_RULES: ReadonlyArray<PatternRule> = [
  "SiteDO",
  "KageSiteDO",
  "FumiSiteDO",
  "SearchIndexDO",
  "PostCommentsDO",
  "CommentsIndexDO",
  "SubscribersDO",
  "AudienceDO",
  "EmailDispatchDO",
  "ExtensionDataDO",
  "OverwatchDO",
  "TENANTS_KV",
  "SPRPK1",
  "WPRPK1",
  "toast_blob",
  "toast-blob",
  "1_048_576",
  "1048576",
  "locationHint",
  "StoragePitr",
  "captureBookmark",
  "spooky-admin-gate",
  "spooky-preview-gate",
  "_spooky/internal",
  "_spooky/enter",
  "PLUGIN_SEAL_SECRET"
].map((token) => ({
  label: token,
  regex: new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
}))

const TRADEMARK_REGEX = /ghost|wordpress/i

interface Violation {
  readonly file: string
  readonly line?: number
  readonly rule: string
  readonly snippet?: string
}

const violations: Array<Violation> = []
let filesScanned = 0

function walk(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    const rel = relative(ROOT, abs).replaceAll("\\", "/")

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue
      walk(abs)
      continue
    }

    if (FORBIDDEN_FILENAMES.has(entry.name)) {
      violations.push({
        file: rel,
        rule: `Forbidden cloud config file: ${entry.name}`
      })
      continue
    }

    if (IGNORED_FILES.has(rel)) continue
    if (BINARY_EXTS.has(extname(entry.name).toLowerCase())) continue

    let content: string
    try {
      const st = statSync(abs)
      if (st.size > 5 * 1024 * 1024) continue
      content = readFileSync(abs, "utf8")
    } catch {
      continue
    }

    if (content.includes("\u0000")) continue
    filesScanned += 1

    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? ""
      for (const rule of CLOUD_PACKAGE_AND_TYPE_RULES) {
        if (rule.regex.test(line)) {
          violations.push({
            file: rel,
            line: i + 1,
            rule: `Forbidden Cloud package/type: ${rule.label}`,
            snippet: line.trim().slice(0, 140)
          })
        }
      }
      for (const rule of PROPRIETARY_TOKEN_RULES) {
        if (rule.regex.test(line)) {
          violations.push({
            file: rel,
            line: i + 1,
            rule: `Forbidden proprietary cloud token: ${rule.label}`,
            snippet: line.trim().slice(0, 140)
          })
        }
      }
    }

    if (basename(abs) === "package.json") {
      checkPackageJsonTrademarks(rel, content)
    } else if (basename(abs) === "Cargo.toml") {
      checkCargoTomlTrademarks(rel, content)
    }
  }
}

function checkWorkspaceDirTrademarks(): void {
  for (const rootDir of ["packages", "crates", "adapters", "apps"]) {
    const absRoot = join(ROOT, rootDir)
    let entries
    try {
      entries = readdirSync(absRoot, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (TRADEMARK_REGEX.test(entry.name)) {
        violations.push({
          file: `${rootDir}/${entry.name}`,
          rule: `Trademark hygiene violation: workspace directory '${entry.name}' contains forbidden trademark`
        })
      }
    }
  }
}

function checkPackageJsonTrademarks(rel: string, content: string): void {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(content) as Record<string, unknown>
  } catch {
    return
  }

  if (typeof parsed.name === "string" && TRADEMARK_REGEX.test(parsed.name)) {
    violations.push({
      file: rel,
      rule: `Trademark hygiene violation: package.json name '${parsed.name}' contains forbidden trademark`
    })
  }

  if (typeof parsed.bin === "string") {
    if (TRADEMARK_REGEX.test(parsed.bin)) {
      violations.push({
        file: rel,
        rule: `Trademark hygiene violation: package.json bin '${parsed.bin}' contains forbidden trademark`
      })
    }
  } else if (parsed.bin && typeof parsed.bin === "object") {
    for (const binName of Object.keys(parsed.bin as Record<string, unknown>)) {
      if (TRADEMARK_REGEX.test(binName)) {
        violations.push({
          file: rel,
          rule: `Trademark hygiene violation: package.json bin key '${binName}' contains forbidden trademark`
        })
      }
    }
  }
}

function checkCargoTomlTrademarks(rel: string, content: string): void {
  let currentSection = ""
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = (lines[i] ?? "").replace(/#.*$/, "").trim()
    if (!raw) continue

    const sectionMatch = raw.match(/^\[+([^\]]+)\]+$/)
    if (sectionMatch) {
      currentSection = sectionMatch[1]?.trim() ?? ""
      continue
    }

    if (
      currentSection === "package" ||
      currentSection === "lib" ||
      currentSection === "bin" ||
      currentSection === "example"
    ) {
      const nameMatch = raw.match(/^name\s*=\s*"([^"]+)"/)
      if (nameMatch) {
        const val = nameMatch[1] ?? ""
        if (TRADEMARK_REGEX.test(val)) {
          violations.push({
            file: rel,
            line: i + 1,
            rule: `Trademark hygiene violation: Cargo.toml [${currentSection}].name '${val}' contains forbidden trademark`
          })
        }
      }
    }
  }
}

checkWorkspaceDirTrademarks()
walk(ROOT)

if (violations.length > 0) {
  console.error(`\n[verify-zero-cloud-leak] FAILED with ${violations.length} violation(s):\n`)
  for (const v of violations) {
    const loc = v.line !== undefined ? `${v.file}:${v.line}` : v.file
    console.error(`  - ${loc} — ${v.rule}`)
    if (v.snippet) {
      console.error(`      ${v.snippet}`)
    }
  }
  console.error("")
  process.exit(1)
}

console.log(
  `[verify-zero-cloud-leak] PASSED: ${filesScanned} files scanned — 0 cloud leaks, 0 proprietary tokens, 0 trademark violations.`
)
