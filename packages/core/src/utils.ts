/**
 * Canonical engine-neutral, cloud-neutral pure string and byte utilities shared
 * across `@spookysh/core`, `@spookysh/kage`, `@spookysh/fumi`, and downstream runtimes.
 */

const HEX = "0123456789abcdef"

export const nowIso = (): string => new Date().toISOString()

export const escapeHtml = (input: string): string =>
  input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")

export const escapeXml = (input: string): string =>
  input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")

export interface SlugifyOptions {
  readonly fallback?: string
  readonly maxLength?: number
}

export const slugify = (input: string, options?: SlugifyOptions): string => {
  let cleaned = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (options?.maxLength !== undefined && options.maxLength > 0) {
    cleaned = cleaned.slice(0, options.maxLength)
  }
  return cleaned || (options?.fallback ?? "untitled")
}

export const bytesToHex = (bytes: Uint8Array): string => {
  let out = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    const b = bytes[i]!
    out += HEX[(b >> 4) & 0xf]! + HEX[b & 0xf]!
  }
  return out
}

export const toBase64Url = (bytes: Uint8Array): string => {
  let bin = ""
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]!)
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export const fromBase64Url = (b64u: string): Uint8Array => {
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

export * from "./utils/markdown.ts"
