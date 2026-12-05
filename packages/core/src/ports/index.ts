import { Context, Data, type Effect } from "effect"

export class PortError extends Data.TaggedError("PortError")<{
  readonly kind: "NOT_FOUND" | "CONFLICT" | "QUOTA_EXCEEDED" | "IO_ERROR" | "VALIDATION_ERROR"
  readonly message: string
}> {}

export interface TextColumnCodecShape {
  readonly encode: (namespace: string, utf8: string) => Effect.Effect<Uint8Array | string, PortError>
  readonly decode: (raw: Uint8Array | string | null) => Effect.Effect<string | null, PortError>
}
export class TextColumnCodec extends Context.Service<TextColumnCodec, TextColumnCodecShape>()(
  "@spookysh/core/ports/TextColumnCodec"
) {}

export interface RevisionEntry {
  readonly revisionId: string
  readonly entityType: string
  readonly entityId: string
  readonly authorId: string | null
  readonly title: string
  readonly sourcePayload: string
  readonly createdAt: string
}
export interface RevisionStoreShape {
  readonly append: (entry: Omit<RevisionEntry, "revisionId">) => Effect.Effect<RevisionEntry, PortError>
  readonly list: (
    entityType: string,
    entityId: string,
    limit: number
  ) => Effect.Effect<ReadonlyArray<Omit<RevisionEntry, "sourcePayload">>, PortError>
  readonly get: (entityType: string, entityId: string, revisionId: string) => Effect.Effect<RevisionEntry, PortError>
}
export class RevisionStore extends Context.Service<RevisionStore, RevisionStoreShape>()(
  "@spookysh/core/ports/RevisionStore"
) {}

export interface BlobStoreShape {
  readonly put: (
    key: string,
    bytes: Uint8Array | ReadableStream<Uint8Array>,
    opts: { readonly contentType: string; readonly cacheControl?: string }
  ) => Effect.Effect<{ readonly publicUrl: string; readonly byteSize: number }, PortError>
  readonly get: (
    key: string
  ) => Effect.Effect<{ readonly stream: ReadableStream<Uint8Array>; readonly contentType: string; readonly byteSize: number } | null, PortError>
  readonly delete: (key: string) => Effect.Effect<void, PortError>
}
export class BlobStore extends Context.Service<BlobStore, BlobStoreShape>()("@spookysh/core/ports/BlobStore") {}

export interface KvStoreShape {
  readonly get: (key: string) => Effect.Effect<string | null, PortError>
  readonly set: (key: string, value: string, ttlSeconds?: number) => Effect.Effect<void, PortError>
  readonly delete: (key: string) => Effect.Effect<void, PortError>
}
export class KvStore extends Context.Service<KvStore, KvStoreShape>()("@spookysh/core/ports/KvStore") {}

export interface SearchDocument {
  readonly id: string
  readonly entityType: string
  readonly slug: string
  readonly urlPath: string
  readonly title: string
  readonly excerpt: string
  readonly plaintext: string
  readonly taxonomySlugs: ReadonlyArray<string>
  readonly locale: string | null
  readonly publishedAt: string | null
}
export interface SearchHit {
  readonly id: string
  readonly entityType: string
  readonly title: string
  readonly urlPath: string
  readonly snippet: string
  readonly score: number
}
export interface SearchPortShape {
  readonly upsertDocuments: (docs: ReadonlyArray<SearchDocument>) => Effect.Effect<void, PortError>
  readonly deleteDocuments: (ids: ReadonlyArray<string>) => Effect.Effect<void, PortError>
  readonly query: (q: {
    readonly text: string
    readonly entityTypes?: ReadonlyArray<string>
    readonly locale?: string
    readonly limit: number
  }) => Effect.Effect<ReadonlyArray<SearchHit>, PortError>
  readonly rebuildAll: (docs: ReadonlyArray<SearchDocument>) => Effect.Effect<void, PortError>
}
export class SearchPort extends Context.Service<SearchPort, SearchPortShape>()("@spookysh/core/ports/SearchPort") {}

export type CommentModerationStatus = "approved" | "pending" | "spam" | "trash"

export interface CanonicalComment {
  readonly id: string
  readonly postId: string
  readonly parentId: string | null
  readonly authorName: string
  readonly authorEmail: string
  readonly authorUrl: string | null
  readonly memberOrUserId: string | null
  readonly contentHtml: string
  readonly contentRaw: string
  readonly status: CommentModerationStatus
  readonly createdAt: string
}
export interface CommentPortShape {
  readonly listForPost: (
    postId: string,
    opts?: { readonly includePending?: boolean }
  ) => Effect.Effect<ReadonlyArray<CanonicalComment>, PortError>
  readonly listGlobalModeration: (opts: {
    readonly status?: CommentModerationStatus
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<
    {
      readonly items: ReadonlyArray<CanonicalComment>
      readonly counts: Record<CommentModerationStatus, number>
      readonly nextCursor: string | null
    },
    PortError
  >
  readonly create: (input: Omit<CanonicalComment, "id" | "createdAt">) => Effect.Effect<CanonicalComment, PortError>
  readonly moderate: (commentId: string, status: CommentModerationStatus) => Effect.Effect<CanonicalComment, PortError>
  readonly delete: (commentId: string) => Effect.Effect<void, PortError>
}
export class CommentPort extends Context.Service<CommentPort, CommentPortShape>()("@spookysh/core/ports/CommentPort") {}

export interface SubscriberRecord {
  readonly id: string
  readonly login: string
  readonly email: string
  readonly displayName: string
  readonly passwordHash: string
  readonly roles: ReadonlyArray<string>
  readonly meta: Record<string, string>
  readonly createdAt: string
}
export interface SubscriberPortShape {
  readonly findByEmailOrLogin: (identifier: string) => Effect.Effect<SubscriberRecord | null, PortError>
  readonly getById: (id: string) => Effect.Effect<SubscriberRecord | null, PortError>
  readonly create: (input: Omit<SubscriberRecord, "id" | "createdAt">) => Effect.Effect<SubscriberRecord, PortError>
  readonly update: (id: string, patch: Partial<SubscriberRecord>) => Effect.Effect<SubscriberRecord, PortError>
  readonly list: (opts: {
    readonly role?: string
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<
    { readonly items: ReadonlyArray<SubscriberRecord>; readonly total: number; readonly nextCursor: string | null },
    PortError
  >
}
export class SubscriberPort extends Context.Service<SubscriberPort, SubscriberPortShape>()(
  "@spookysh/core/ports/SubscriberPort"
) {}

export interface AudienceMemberRecord {
  readonly id: string
  readonly email: string
  readonly name: string | null
  readonly status: "free" | "paid" | "comped" | "unsubscribed" | "blocked"
  readonly labels: ReadonlyArray<string>
  readonly tierIds: ReadonlyArray<string>
  readonly newsletterIds: ReadonlyArray<string>
  readonly createdAt: string
}
export interface AudiencePortShape {
  readonly findByEmail: (email: string) => Effect.Effect<AudienceMemberRecord | null, PortError>
  readonly getById: (id: string) => Effect.Effect<AudienceMemberRecord | null, PortError>
  readonly upsert: (
    input: Partial<AudienceMemberRecord> & { readonly email: string }
  ) => Effect.Effect<AudienceMemberRecord, PortError>
  readonly delete: (id: string) => Effect.Effect<void, PortError>
  readonly list: (opts: {
    readonly status?: AudienceMemberRecord["status"]
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<
    { readonly items: ReadonlyArray<AudienceMemberRecord>; readonly total: number; readonly nextCursor: string | null },
    PortError
  >
}
export class AudiencePort extends Context.Service<AudiencePort, AudiencePortShape>()(
  "@spookysh/core/ports/AudiencePort"
) {}

export interface ExtensionStoragePortShape {
  readonly kvGet: (extSlug: string, key: string) => Effect.Effect<Uint8Array | null, PortError>
  readonly kvSet: (extSlug: string, key: string, value: Uint8Array) => Effect.Effect<void, PortError>
  readonly kvDelete: (extSlug: string, key: string) => Effect.Effect<void, PortError>
  readonly kvList: (extSlug: string, prefix: string, limit: number) => Effect.Effect<ReadonlyArray<string>, PortError>
  readonly verifyWasmBinary?: (
    extSlug: string,
    wasmBytes: Uint8Array,
    sealMeta: Record<string, string>
  ) => Effect.Effect<void, PortError>
}
export class ExtensionStoragePort extends Context.Service<ExtensionStoragePort, ExtensionStoragePortShape>()(
  "@spookysh/core/ports/ExtensionStoragePort"
) {}

export interface MailPortShape {
  readonly sendTransactional: (msg: {
    readonly to: string
    readonly fromName?: string
    readonly replyTo?: string
    readonly subject: string
    readonly html: string
    readonly text?: string
    readonly tags?: ReadonlyArray<string>
  }) => Effect.Effect<{ readonly messageId: string }, PortError>
  readonly dispatchBulkCampaign?: (
    campaignId: string,
    batch: ReadonlyArray<{
      readonly recipientEmail: string
      readonly renderedHtml: string
      readonly unsubscribeUrl: string
    }>
  ) => Effect.Effect<{ readonly queued: number }, PortError>
}
export class MailPort extends Context.Service<MailPort, MailPortShape>()("@spookysh/core/ports/MailPort") {}

export interface RouteLifecycleHookShape {
  readonly onPublicRoutesChanged: (summary: {
    readonly publishedPaths: ReadonlyArray<string>
    readonly redirects: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent: boolean }>
  }) => Effect.Effect<void, never>
}
export class RouteLifecycleHook extends Context.Service<RouteLifecycleHook, RouteLifecycleHookShape>()(
  "@spookysh/core/ports/RouteLifecycleHook"
) {}
