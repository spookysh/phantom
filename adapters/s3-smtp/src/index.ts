import { Layer } from "effect"
import type { BlobStore, MailPort } from "@spookysh/phantom/ports"
import { makeS3BlobStoreLayer, type S3BlobStoreConfig } from "./s3-blob-store.ts"
import {
  makeSmtpMailPortLayer,
  makeWebhookMailPortLayer,
  type SmtpMailPortConfig,
  type WebhookMailPortConfig
} from "./mail-port.ts"

export * from "./sigv4.ts"
export * from "./s3-blob-store.ts"
export * from "./mail-port.ts"

export type S3SmtpConfig = {
  readonly s3: S3BlobStoreConfig
  readonly mail:
    | ({ readonly mode: "webhook" } & WebhookMailPortConfig)
    | ({ readonly mode: "smtp" } & SmtpMailPortConfig)
}

/**
 * Composes an S3-compatible `BlobStore` (pure Web Crypto SigV4) with either an HTTP Webhook
 * or direct RFC 5321 SMTP `MailPort` for self-hosted deployments.
 */
export function makeS3SmtpLayer(config: S3SmtpConfig): Layer.Layer<BlobStore | MailPort> {
  const blobLayer = makeS3BlobStoreLayer(config.s3)
  const mailLayer =
    config.mail.mode === "smtp"
      ? makeSmtpMailPortLayer(config.mail)
      : makeWebhookMailPortLayer(config.mail)
  return Layer.mergeAll(blobLayer, mailLayer)
}
