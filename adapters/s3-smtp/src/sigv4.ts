const textEncoder = new TextEncoder()

export interface AwsV4Credentials {
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly sessionToken?: string
}

export interface SignAwsV4Input {
  readonly method: string
  readonly url: URL | string
  readonly region: string
  readonly service: string
  readonly credentials: AwsV4Credentials
  readonly headers?: Record<string, string>
  readonly body?: Uint8Array | string | null
  readonly date?: Date
}

export interface SignedAwsV4Request {
  readonly url: string
  readonly headers: Record<string, string>
  readonly amzDate: string
  readonly authorization: string
  readonly payloadHash: string
}

function toHex(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0")
  }
  return out
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? textEncoder.encode(data) : data
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes))
  return toHex(new Uint8Array(digest))
}

async function hmacSha256(key: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, toArrayBuffer(textEncoder.encode(message)))
  return new Uint8Array(sig)
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function canonicalizePathname(pathname: string): string {
  if (!pathname || pathname === "/") return "/"
  return pathname
    .split("/")
    .map((segment) => rfc3986Encode(decodeURIComponent(segment)))
    .join("/")
}

function canonicalizeQuery(searchParams: URLSearchParams): string {
  const pairs: Array<readonly [string, string]> = []
  searchParams.forEach((value, key) => {
    pairs.push([rfc3986Encode(key), rfc3986Encode(value)])
  })
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
  return pairs.map(([k, v]) => `${k}=${v}`).join("&")
}

function formatAmzDate(date: Date): { readonly amzDate: string; readonly dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "")
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8)
  }
}

/**
 * Pure Web Crypto (`crypto.subtle`) AWS Signature Version 4 request signer.
 * Compatible with S3, MinIO, Backblaze B2, Tigris, DigitalOcean Spaces, and other S3 APIs.
 */
export async function signAwsV4Request(input: SignAwsV4Input): Promise<SignedAwsV4Request> {
  const urlObj = typeof input.url === "string" ? new URL(input.url) : new URL(input.url.toString())
  const method = input.method.toUpperCase()
  const { amzDate, dateStamp } = formatAmzDate(input.date ?? new Date())

  const bodyBytes =
    input.body === undefined || input.body === null
      ? new Uint8Array(0)
      : typeof input.body === "string"
        ? textEncoder.encode(input.body)
        : input.body
  const payloadHash = await sha256Hex(bodyBytes)

  const headerMap = new Map<string, string>()
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      headerMap.set(k.toLowerCase().trim(), v.trim().replace(/\s+/g, " "))
    }
  }
  headerMap.set("host", urlObj.host)
  headerMap.set("x-amz-content-sha256", payloadHash)
  headerMap.set("x-amz-date", amzDate)
  if (input.credentials.sessionToken) {
    headerMap.set("x-amz-security-token", input.credentials.sessionToken)
  }

  const sortedHeaderKeys = Array.from(headerMap.keys()).sort()
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headerMap.get(k) ?? ""}\n`).join("")
  const signedHeaders = sortedHeaderKeys.join(";")

  const canonicalRequest = [
    method,
    canonicalizePathname(urlObj.pathname),
    canonicalizeQuery(urlObj.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n")

  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join("\n")

  const kDate = await hmacSha256(textEncoder.encode(`AWS4${input.credentials.secretAccessKey}`), dateStamp)
  const kRegion = await hmacSha256(kDate, input.region)
  const kService = await hmacSha256(kRegion, input.service)
  const kSigning = await hmacSha256(kService, "aws4_request")
  const signature = toHex(await hmacSha256(kSigning, stringToSign))

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  const finalHeaders: Record<string, string> = {}
  for (const [k, v] of headerMap) {
    if (k === "host") continue
    finalHeaders[k] = v
  }
  finalHeaders["authorization"] = authorization

  return {
    url: urlObj.toString(),
    headers: finalHeaders,
    amzDate,
    authorization,
    payloadHash
  }
}
