const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const toHex = (bytes: Uint8Array): string => {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0")
  }
  return out
}

export const fromHex = (hex: string): Uint8Array => {
  const clean = hex.trim()
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string")
  }
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export const randomHex = (byteLength = 12): string => {
  const buf = new Uint8Array(byteLength)
  crypto.getRandomValues(buf)
  return toHex(buf)
}

export const randomObjectId = (): string => randomHex(12)

export const randomUuid = (): string => crypto.randomUUID()

export const sha256Hex = async (data: Uint8Array | string): Promise<string> => {
  const raw = typeof data === "string" ? encoder.encode(data) : data
  const bytes = new Uint8Array(raw.byteLength)
  bytes.set(raw)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return toHex(new Uint8Array(digest))
}

const base64UrlEncodeBytes = (bytes: Uint8Array): string => {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

const base64UrlDecodeBytes = (b64u: string): Uint8Array => {
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export const base64UrlEncodeJson = (value: unknown): string =>
  base64UrlEncodeBytes(encoder.encode(JSON.stringify(value)))

export const base64UrlDecodeJson = <T = Record<string, unknown>>(b64u: string): T =>
  JSON.parse(decoder.decode(base64UrlDecodeBytes(b64u))) as T

export const constantTimeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!
  }
  return diff === 0
}

const PBKDF2_ITERATIONS = 50_000

export const hashPassword = async (password: string): Promise<string> => {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  )
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`
}

export const verifyPassword = async (password: string, storedHash: string): Promise<boolean> => {
  const parts = storedHash.split("$")
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false
  const iterations = Number.parseInt(parts[1]!, 10)
  if (!Number.isFinite(iterations) || iterations < 1000) return false
  const salt = new Uint8Array(fromHex(parts[2]!))
  const expected = fromHex(parts[3]!)
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    expected.length * 8
  )
  return constantTimeEqual(new Uint8Array(bits), expected)
}

export const hmacSha256 = async (secretBytes: Uint8Array, message: string): Promise<Uint8Array> => {
  const keyBuf = new Uint8Array(secretBytes.byteLength)
  keyBuf.set(secretBytes)
  const key = await crypto.subtle.importKey("raw", keyBuf, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message))
  return new Uint8Array(sig)
}

export interface GhostJwtHeader {
  readonly alg: string
  readonly typ?: string
  readonly kid?: string
}

export interface GhostJwtPayload {
  readonly iat?: number
  readonly exp?: number
  readonly aud?: string
  readonly [key: string]: unknown
}

/** Signs a Ghost Admin API HS256 JWT using a Ghost `id:hexSecret` key. */
export const signGhostAdminJwt = async (
  keyId: string,
  hexSecret: string,
  opts?: { readonly audience?: string; readonly ttlSeconds?: number; readonly nowSeconds?: number }
): Promise<string> => {
  const now = opts?.nowSeconds ?? Math.floor(Date.now() / 1000)
  const header: GhostJwtHeader = { alg: "HS256", typ: "JWT", kid: keyId }
  const payload: GhostJwtPayload = {
    iat: now,
    exp: now + (opts?.ttlSeconds ?? 300),
    aud: opts?.audience ?? "/admin/"
  }
  const signingInput = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`
  const sig = await hmacSha256(fromHex(hexSecret), signingInput)
  return `${signingInput}.${base64UrlEncodeBytes(sig)}`
}

export const parseGhostJwtUnverified = (
  token: string
): { readonly header: GhostJwtHeader; readonly payload: GhostJwtPayload; readonly signingInput: string; readonly signature: Uint8Array } | null => {
  const parts = token.split(".")
  if (parts.length !== 3) return null
  try {
    const header = base64UrlDecodeJson<GhostJwtHeader>(parts[0]!)
    const payload = base64UrlDecodeJson<GhostJwtPayload>(parts[1]!)
    const signature = base64UrlDecodeBytes(parts[2]!)
    return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature }
  } catch {
    return null
  }
}

/** Verifies a Ghost Admin API HS256 JWT against a hex-encoded API key secret. */
export const verifyGhostAdminJwt = async (
  token: string,
  hexSecret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<{ readonly valid: true; readonly payload: GhostJwtPayload; readonly kid: string } | { readonly valid: false; readonly reason: string }> => {
  const parsed = parseGhostJwtUnverified(token)
  if (!parsed) return { valid: false, reason: "Malformed JWT" }
  if (parsed.header.alg !== "HS256") return { valid: false, reason: "Unsupported JWT algorithm" }
  if (!parsed.header.kid) return { valid: false, reason: "Missing kid header" }
  const exp = parsed.payload.exp
  if (typeof exp !== "number" || exp < nowSeconds - 30) {
    return { valid: false, reason: "JWT expired" }
  }
  const iat = parsed.payload.iat
  if (typeof iat === "number" && iat > nowSeconds + 300) {
    return { valid: false, reason: "JWT issued in the future" }
  }
  let secretBytes: Uint8Array
  try {
    secretBytes = fromHex(hexSecret)
  } catch {
    return { valid: false, reason: "Invalid API key secret" }
  }
  const expectedSig = await hmacSha256(secretBytes, parsed.signingInput)
  if (!constantTimeEqual(parsed.signature, expectedSig)) {
    return { valid: false, reason: "Invalid JWT signature" }
  }
  return { valid: true, payload: parsed.payload, kid: parsed.header.kid }
}

export const parseCookies = (cookieHeader: string | null): Record<string, string> => {
  const out = Object.create(null) as Record<string, string>
  if (!cookieHeader) return out
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue
    try {
      out[k] = decodeURIComponent(v)
    } catch {
      out[k] = v
    }
  }
  return out
}
