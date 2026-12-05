import type { Layer } from "effect"
import type { SqlClient } from "effect/sql"
import type {
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  SubscriberPort,
  TextColumnCodec
} from "@spookysh/core/ports"

export const FUMI_ENGINE_VERSION = "7.1.5"

export type FumiPorts =
  | SqlClient.SqlClient
  | TextColumnCodec
  | RevisionStore
  | BlobStore
  | KvStore
  | SearchPort
  | CommentPort
  | SubscriberPort
  | ExtensionStoragePort
  | MailPort
  | RouteLifecycleHook

export interface FumiAdminAsset {
  readonly bytes: Uint8Array
  readonly contentType: string
}

export interface FumiHandlerOptions {
  readonly siteId?: string
  readonly siteUrl: string
  readonly adminEmail?: string
  readonly adminPassword?: string
  readonly adminName?: string
  readonly title?: string
  readonly authSecret?: string
  readonly adminDistDir?: string
  readonly adminAssets?: ReadonlyMap<string, FumiAdminAsset>
  readonly layer: Layer.Layer<FumiPorts, any, never>
}

export const escapeHtml = (input: string): string =>
  input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")

export const escapeAttr = (input: string): string =>
  escapeHtml(input).replaceAll("`", "&#96;")

export const escUrl = (raw: string): string => {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    (lower.startsWith("data:") && !lower.startsWith("data:image/"))
  ) {
    return ""
  }
  return escapeAttr(trimmed)
}

export const slugify = (input: string, fallback = "item"): string => {
  const cleaned = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180)
  return cleaned || fallback
}

export const nowIso = (): string => new Date().toISOString()

export const toWpDate = (d: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

export const wpDateToIso = (wpDate: string): string => {
  if (!wpDate || wpDate.startsWith("0000-00-00")) {
    return new Date(0).toISOString()
  }
  if (wpDate.includes("T")) {
    const parsed = new Date(wpDate)
    return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
  }
  const parsed = new Date(`${wpDate.replace(" ", "T")}Z`)
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
}

export const isoToWpDate = (iso: string): string => {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return toWpDate(new Date())
  return toWpDate(parsed)
}

const HEX = "0123456789abcdef"

export const bytesToHex = (bytes: Uint8Array): string => {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!
    out += HEX[(b >> 4) & 0xf]! + HEX[b & 0xf]!
  }
  return out
}

export const randomHex = (byteLength = 16): string => {
  const buf = new Uint8Array(byteLength)
  crypto.getRandomValues(buf)
  return bytesToHex(buf)
}

export const sha256Hex = async (input: string | Uint8Array): Promise<string> => {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const digest = await crypto.subtle.digest("SHA-256", copy)
  return bytesToHex(new Uint8Array(digest))
}

export const hmacSha256Hex = async (secret: string, message: string): Promise<string> => {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message))
  return bytesToHex(new Uint8Array(sig))
}

export const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomHex(16)
  const iterations = 100_000
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" },
    keyMaterial,
    256
  )
  const hashHex = bytesToHex(new Uint8Array(bits))
  return `$fumi$pbkdf2-sha256$${iterations}$${salt}$${hashHex}`
}

export const verifyPassword = async (password: string, storedHash: string): Promise<boolean> => {
  if (!storedHash) return false
  if (storedHash.startsWith("$fumi$pbkdf2-sha256$")) {
    const parts = storedHash.split("$")
    // ["", "fumi", "pbkdf2-sha256", iterations, salt, hashHex]
    if (parts.length !== 6) return false
    const iterations = Number.parseInt(parts[3]!, 10)
    const salt = parts[4]!
    const expectedHex = parts[5]!
    if (!Number.isFinite(iterations) || iterations <= 0) return false
    const enc = new TextEncoder()
    const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"])
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" },
      keyMaterial,
      256
    )
    return timingSafeEqual(bytesToHex(new Uint8Array(bits)), expectedHex)
  }
  if (storedHash.startsWith("$sha256$")) {
    const expected = storedHash.slice("$sha256$".length)
    const actual = await sha256Hex(password)
    return timingSafeEqual(actual, expected)
  }
  return timingSafeEqual(password, storedHash)
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const safeJsonParse = <T = unknown>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
