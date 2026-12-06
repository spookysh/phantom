export const jsonResponse = (body: unknown, status = 200, extraHeaders?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders
    }
  })

export const ghostError = (
  message: string,
  status = 400,
  type = "BadRequestError",
  context?: string
): Response =>
  jsonResponse(
    {
      errors: [
        {
          message,
          type,
          ...(context ? { context } : {})
        }
      ]
    },
    status
  )

export const htmlResponse = (html: string, status = 200, extraHeaders?: Record<string, string>): Response =>
  new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...extraHeaders
    }
  })

export const xmlResponse = (xml: string, status = 200, contentType = "application/xml; charset=utf-8"): Response =>
  new Response(xml, {
    status,
    headers: { "content-type": contentType }
  })

export const readJsonBody = async <T = Record<string, unknown>>(req: Request): Promise<T | null> => {
  try {
    const text = await req.text()
    if (!text.trim()) return {} as T
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

export const trimSlashes = (p: string): string => p.replace(/^\/+|\/+$/g, "")

export const parseLimit = (raw: string | null, fallback = 15): number => {
  if (!raw) return fallback
  if (raw === "all") return 1000
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : fallback
}

export const parsePage = (raw: string | null): number => {
  if (!raw) return 1
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n > 0 ? n : 1
}
