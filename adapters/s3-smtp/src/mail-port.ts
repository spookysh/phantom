import { createConnection, type Socket } from "node:net"
import { connect as tlsConnect, type TLSSocket } from "node:tls"
import { randomUUID } from "node:crypto"
import { Effect, Layer } from "effect"
import { MailPort, PortError } from "@spookysh/phantom/ports"

export interface WebhookMailPortConfig {
  readonly endpoint: string
  readonly fromEmail: string
  readonly defaultFromName?: string
  readonly apiKey?: string
  readonly headers?: Record<string, string>
  readonly fetch?: typeof globalThis.fetch
}

/**
 * HTTP/Webhook `MailPort` adapter for transactional & bulk email delivery
 * (works with Cloudflare Email Service, Amazon SES, Mailgun, or custom self-hosted HTTP mail relays).
 */
export function makeWebhookMailPortLayer(config: WebhookMailPortConfig): Layer.Layer<MailPort> {
  const fetchFn = config.fetch ?? globalThis.fetch

  const postPayload = async (payload: Record<string, unknown>): Promise<{ messageId: string }> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
      ...(config.headers ?? {})
    }
    const res = await fetchFn(config.endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => "")
      throw new Error(`Mail webhook returned ${res.status}: ${errText.slice(0, 200)}`)
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string; messageId?: string }
    return { messageId: json.messageId ?? json.id ?? `webhook-${randomUUID()}` }
  }

  return Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.tryPromise({
        try: () =>
          postPayload({
            from: msg.fromName ?? config.defaultFromName
              ? `${msg.fromName ?? config.defaultFromName} <${config.fromEmail}>`
              : config.fromEmail,
            to: msg.to,
            reply_to: msg.replyTo,
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            tags: msg.tags
          }),
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `WebhookMailPort.sendTransactional: ${err instanceof Error ? err.message : String(err)}`
          })
      }),

    dispatchBulkCampaign: (campaignId, batch) =>
      Effect.tryPromise({
        try: async () => {
          let queued = 0
          for (const recipient of batch) {
            await postPayload({
              from: config.defaultFromName
                ? `${config.defaultFromName} <${config.fromEmail}>`
                : config.fromEmail,
              to: recipient.recipientEmail,
              subject: `Campaign ${campaignId}`,
              html: recipient.renderedHtml,
              headers: {
                "List-Unsubscribe": `<${recipient.unsubscribeUrl}>`
              },
              tags: ["campaign", campaignId]
            })
            queued += 1
          }
          return { queued }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `WebhookMailPort.dispatchBulkCampaign: ${err instanceof Error ? err.message : String(err)}`
          })
      })
  })
}

export interface SmtpMailPortConfig {
  readonly host: string
  readonly port: number
  readonly secure?: boolean
  readonly username?: string
  readonly password?: string
  readonly fromEmail: string
  readonly defaultFromName?: string
  readonly heloDomain?: string
}

function readSmtpResponse(socket: Socket | TLSSocket): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    let buffer = ""
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8")
      const lines = buffer.split("\r\n").filter(Boolean)
      const last = lines[lines.length - 1]
      if (last && /^\d{3} /.test(last)) {
        cleanup()
        resolve({ code: Number(last.slice(0, 3)), text: buffer })
      }
    }
    const onErr = (err: Error) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      socket.off("data", onData)
      socket.off("error", onErr)
    }
    socket.on("data", onData)
    socket.on("error", onErr)
  })
}

async function sendSmtpCommand(
  socket: Socket | TLSSocket,
  command: string,
  expectedPrefix: number
): Promise<string> {
  socket.write(`${command}\r\n`)
  const res = await readSmtpResponse(socket)
  if (Math.floor(res.code / 100) !== expectedPrefix) {
    throw new Error(`SMTP error (${res.code}) on '${command.split(" ")[0]}': ${res.text.trim()}`)
  }
  return res.text
}

function sanitizeHeaderValue(val: string): string {
  return val.replace(/[\r\n]+/g, " ").trim()
}

function dotStuffBody(body: string): string {
  return body.replace(/\r?\n/g, "\r\n").replace(/(^|\r\n)\./g, "$1..")
}

async function sendSingleSmtpMessage(
  config: SmtpMailPortConfig,
  msg: {
    readonly to: string
    readonly fromName?: string
    readonly replyTo?: string
    readonly subject: string
    readonly html: string
    readonly text?: string
  }
): Promise<{ messageId: string }> {
  const messageId = `<${randomUUID()}@${config.heloDomain ?? "spooky.local"}>`
  const socket: Socket | TLSSocket = config.secure
    ? tlsConnect({ host: config.host, port: config.port })
    : createConnection({ host: config.host, port: config.port })

  try {
    const greeting = await readSmtpResponse(socket)
    if (greeting.code !== 220) {
      throw new Error(`Unexpected SMTP greeting (${greeting.code}): ${greeting.text.trim()}`)
    }
    await sendSmtpCommand(socket, `EHLO ${config.heloDomain ?? "spooky.local"}`, 2)

    if (config.username && config.password) {
      const authToken = Buffer.from(`\u0000${config.username}\u0000${config.password}`).toString("base64")
      await sendSmtpCommand(socket, `AUTH PLAIN ${authToken}`, 2)
    }

    await sendSmtpCommand(socket, `MAIL FROM:<${sanitizeHeaderValue(config.fromEmail)}>`, 2)
    await sendSmtpCommand(socket, `RCPT TO:<${sanitizeHeaderValue(msg.to)}>`, 2)
    await sendSmtpCommand(socket, "DATA", 3)

    const fromHeader =
      msg.fromName ?? config.defaultFromName
        ? `${sanitizeHeaderValue(msg.fromName ?? config.defaultFromName ?? "")} <${sanitizeHeaderValue(config.fromEmail)}>`
        : sanitizeHeaderValue(config.fromEmail)

    const headers = [
      `Message-ID: ${messageId}`,
      `Date: ${new Date().toUTCString()}`,
      `From: ${fromHeader}`,
      `To: ${sanitizeHeaderValue(msg.to)}`,
      ...(msg.replyTo ? [`Reply-To: ${sanitizeHeaderValue(msg.replyTo)}`] : []),
      `Subject: ${sanitizeHeaderValue(msg.subject)}`,
      "MIME-Version: 1.0",
      "Content-Type: text/html; charset=utf-8"
    ].join("\r\n")

    const payload = `${headers}\r\n\r\n${dotStuffBody(msg.html)}\r\n.`
    await sendSmtpCommand(socket, payload, 2)
    await sendSmtpCommand(socket, "QUIT", 2).catch(() => undefined)
    return { messageId }
  } finally {
    socket.destroy()
  }
}

/**
 * Direct RFC 5321 SMTP `MailPort` adapter (zero third-party deps).
 */
export function makeSmtpMailPortLayer(config: SmtpMailPortConfig): Layer.Layer<MailPort> {
  return Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.tryPromise({
        try: () => sendSingleSmtpMessage(config, msg),
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `SmtpMailPort.sendTransactional: ${err instanceof Error ? err.message : String(err)}`
          })
      }),
    dispatchBulkCampaign: (campaignId, batch) =>
      Effect.tryPromise({
        try: async () => {
          let queued = 0
          for (const item of batch) {
            await sendSingleSmtpMessage(config, {
              to: item.recipientEmail,
              subject: `Campaign ${campaignId}`,
              html: item.renderedHtml
            })
            queued += 1
          }
          return { queued }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `SmtpMailPort.dispatchBulkCampaign: ${err instanceof Error ? err.message : String(err)}`
          })
      })
  })
}
