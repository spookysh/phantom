import { Data, Effect } from "effect"
import {
  decodePluginUiScreenEffect,
  type InstalledPluginWire,
  type PluginCapability,
  type PluginsListResponse,
  type PluginUiResponse,
  type PluginUiToast,
  type WalrusInstallResponse
} from "./plugin-ui"
import type {
  AcfFieldGroupDef,
  AcfRegistry,
  CustomPostTypeDef,
  CustomTaxonomyDef,
  EdgeRedirectRule,
  EdgeSecurityPolicy,
  EmailProvider,
  MigrationAnalyzeResponse,
  MigrationExecuteOptions,
  MigrationExecuteResponse,
  PaginatedResult,
  PlatformFeatureFlags,
  PostSeoMeta,
  PublicEmailDeliveryConfig,
  RedirectMatchType,
  RedirectStatusCode,
  SearchReplaceResult,
  ShardsOverview,
  ShardsResyncResult,
  SiteCodeInjectionConfig,
  SiteCookieBannerConfig,
  SiteStatus,
  StoredFormSubmission,
  WpApplicationPassword,
  WpComment,
  WpGlobalStyles,
  WpMediaItem,
  WpNavigation,
  WpPost,
  WpRevision,
  WpSettings,
  WpTemplate,
  WpTerm,
  WpTheme,
  WpUserMe
} from "./wp-types"

export class WpApiError extends Data.TaggedError("WpApiError")<{
  readonly status: number
  readonly code: string
  readonly message: string
}> {}

let currentRestNonce: string | null = null

export function setRestNonce(nonce: string | null): void {
  currentRestNonce = nonce
}

export function getRestNonce(): string | null {
  return currentRestNonce
}

function extractApiError(status: number, body: unknown): WpApiError {
  if (body !== null && typeof body === "object") {
    const obj = body as { code?: unknown; message?: unknown; error?: unknown }
    const message =
      typeof obj.message === "string"
        ? obj.message
        : typeof obj.error === "string"
          ? obj.error
          : `Request failed with status ${status}`
    const code = typeof obj.code === "string" ? obj.code : `http_${status}`
    return new WpApiError({ status, code, message })
  }
  return new WpApiError({
    status,
    code: `http_${status}`,
    message: typeof body === "string" && body.length > 0 ? body : `Request failed with status ${status}`
  })
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      qs.set(k, String(v))
    }
  }
  const encoded = qs.toString()
  return encoded.length > 0 ? `?${encoded}` : ""
}

function fetchRaw(
  url: string,
  init: RequestInit = {}
): Effect.Effect<{ readonly response: Response; readonly data: unknown }, WpApiError> {
  return Effect.gen(function* () {
    const headers = new Headers(init.headers)
    if (currentRestNonce) {
      headers.set("X-WP-Nonce", currentRestNonce)
    }
    if (!(init.body instanceof FormData) && init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json")
    }

    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(url, {
          ...init,
          headers,
          credentials: "include"
        }),
      catch: (err) =>
        new WpApiError({
          status: 0,
          code: "network_error",
          message: err instanceof Error ? err.message : "Network request failed"
        })
    })

    const nextNonce = response.headers.get("X-WP-Nonce")
    if (nextNonce) {
      currentRestNonce = nextNonce
    }

    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (err) =>
        new WpApiError({
          status: response.status,
          code: "read_error",
          message: err instanceof Error ? err.message : "Could not read response body"
        })
    })

    const data: unknown =
      text.length === 0
        ? null
        : yield* Effect.try({
            try: () => JSON.parse(text) as unknown,
            catch: () => text
          }).pipe(Effect.catch(() => Effect.succeed<unknown>(text)))

    if (!response.ok) {
      return yield* Effect.fail(extractApiError(response.status, data))
    }

    return { response, data }
  })
}

function requestJson<T>(url: string, init?: RequestInit): Effect.Effect<T, WpApiError> {
  return fetchRaw(url, init).pipe(Effect.map(({ data }) => data as T))
}

function requestPaginated<T>(
  url: string,
  init?: RequestInit
): Effect.Effect<PaginatedResult<T>, WpApiError> {
  return fetchRaw(url, init).pipe(
    Effect.map(({ response, data }) => {
      const items = Array.isArray(data) ? (data as ReadonlyArray<T>) : []
      const totalHeader = Number.parseInt(response.headers.get("X-WP-Total") ?? "", 10)
      const totalPagesHeader = Number.parseInt(response.headers.get("X-WP-TotalPages") ?? "", 10)
      return {
        items,
        total: Number.isFinite(totalHeader) ? totalHeader : items.length,
        totalPages: Number.isFinite(totalPagesHeader) ? Math.max(1, totalPagesHeader) : 1
      }
    })
  )
}

function postEndpoint(postType = "post", restBase?: string): string {
  if (restBase && restBase.trim()) return `/wp-json/wp/v2/${encodeURIComponent(restBase.trim())}`
  if (postType === "post") return "/wp-json/wp/v2/posts"
  if (postType === "page") return "/wp-json/wp/v2/pages"
  return `/wp-json/wp/v2/${encodeURIComponent(postType)}`
}

export const wpApi = {
  // --- Bootstrap & Auth (`/wp-json/wp-cf/v1/*`) ---
  getStatus: (): Effect.Effect<SiteStatus, WpApiError> =>
    requestJson<SiteStatus>("/wp-json/wp-cf/v1/status").pipe(
      Effect.tap((status) =>
        Effect.sync(() => {
          setRestNonce(status.restNonce)
        })
      )
    ),

  installSite: (input: {
    readonly siteTitle: string
    readonly username: string
    readonly password: string
    readonly email: string
    readonly blogPublic?: boolean | undefined
  }): Effect.Effect<{ readonly ok: true; readonly user: WpUserMe; readonly restNonce: string }, WpApiError> =>
    requestJson<{ readonly ok: true; readonly user: WpUserMe; readonly restNonce: string }>(
      "/wp-json/wp-cf/v1/install",
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    ).pipe(
      Effect.tap((res) =>
        Effect.sync(() => {
          setRestNonce(res.restNonce)
        })
      )
    ),

  login: (input: {
    readonly username: string
    readonly password: string
    readonly remember?: boolean | undefined
  }): Effect.Effect<{ readonly ok: true; readonly user: WpUserMe; readonly restNonce: string }, WpApiError> =>
    requestJson<{ readonly ok: true; readonly user: WpUserMe; readonly restNonce: string }>(
      "/wp-json/wp-cf/v1/login",
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    ).pipe(
      Effect.tap((res) =>
        Effect.sync(() => {
          setRestNonce(res.restNonce)
        })
      )
    ),

  logout: (): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>("/wp-json/wp-cf/v1/logout", {
      method: "POST",
      body: "{}"
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          setRestNonce(null)
        })
      )
    ),

  getHealth: (): Effect.Effect<Record<string, unknown>, WpApiError> =>
    requestJson<Record<string, unknown>>("/__health"),

  // --- Storage Port Topology & Resync (`/wp-json/wp-cf/v1/shards*`) ---
  getShards: (): Effect.Effect<ShardsOverview, WpApiError> =>
    requestJson<ShardsOverview>("/wp-json/wp-cf/v1/shards"),

  resyncShards: (): Effect.Effect<ShardsResyncResult, WpApiError> =>
    requestJson<ShardsResyncResult>("/wp-json/wp-cf/v1/shards/resync", {
      method: "POST",
      body: "{}"
    }),

  // --- Posts, Pages & Custom Post Types ---
  listPosts: (params: {
    readonly postType?: string | undefined
    readonly restBase?: string | undefined
    readonly status?: string | undefined
    readonly search?: string | undefined
    readonly categories?: string | undefined
    readonly page?: number | undefined
    readonly perPage?: number | undefined
  }): Effect.Effect<PaginatedResult<WpPost>, WpApiError> => {
    const endpoint = postEndpoint(params.postType, params.restBase)
    const q = buildQuery({
      context: "edit",
      status: params.status || "any",
      search: params.search,
      categories: params.categories,
      page: params.page ?? 1,
      per_page: params.perPage ?? 20
    })
    return requestPaginated<WpPost>(`${endpoint}${q}`)
  },

  getPost: (id: number, postType = "post", restBase?: string): Effect.Effect<WpPost, WpApiError> => {
    const endpoint = postEndpoint(postType, restBase)
    return requestJson<WpPost>(`${endpoint}/${id}?context=edit`).pipe(
      Effect.catch((err) => {
        // When navigating to /wp-admin/post.php?post=ID we may not know whether ID is a post or page.
        if (err.status === 404 && postType === "post" && !restBase) {
          return requestJson<WpPost>(`/wp-json/wp/v2/pages/${id}?context=edit`)
        }
        return Effect.fail(err)
      })
    )
  },

  createPost: (
    postType: string,
    payload: Record<string, unknown>,
    restBase?: string
  ): Effect.Effect<WpPost, WpApiError> => {
    const endpoint = postEndpoint(postType, restBase)
    return requestJson<WpPost>(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    })
  },

  updatePost: (
    postType: string,
    id: number,
    payload: Record<string, unknown>,
    restBase?: string
  ): Effect.Effect<WpPost, WpApiError> => {
    const endpoint = postEndpoint(postType, restBase)
    return requestJson<WpPost>(`${endpoint}/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    })
  },

  deletePost: (
    postType: string,
    id: number,
    force = false,
    restBase?: string
  ): Effect.Effect<unknown, WpApiError> => {
    const endpoint = postEndpoint(postType, restBase)
    const q = force ? "?force=true" : ""
    return requestJson<unknown>(`${endpoint}/${id}${q}`, { method: "DELETE" })
  },

  duplicatePost: (id: number): Effect.Effect<{ readonly ok: true; readonly post: WpPost }, WpApiError> =>
    requestJson<{ readonly ok: true; readonly post: WpPost }>(`/wp-json/wp-cf/v1/posts/${id}/duplicate`, {
      method: "POST",
      body: "{}"
    }),

  listRevisions: (
    postType: string,
    id: number,
    restBase?: string
  ): Effect.Effect<ReadonlyArray<WpRevision>, WpApiError> => {
    const endpoint = postEndpoint(postType, restBase)
    return requestJson<ReadonlyArray<WpRevision>>(`${endpoint}/${id}/revisions?context=edit`)
  },

  // --- Media ---
  listMedia: (params: {
    readonly search?: string | undefined
    readonly page?: number | undefined
    readonly perPage?: number | undefined
  }): Effect.Effect<PaginatedResult<WpMediaItem>, WpApiError> => {
    const q = buildQuery({
      context: "edit",
      search: params.search,
      page: params.page ?? 1,
      per_page: params.perPage ?? 40
    })
    return requestPaginated<WpMediaItem>(`/wp-json/wp/v2/media${q}`)
  },

  uploadMedia: (
    file: File,
    meta?: { readonly title?: string | undefined; readonly alt_text?: string | undefined }
  ): Effect.Effect<WpMediaItem, WpApiError> => {
    const formData = new FormData()
    formData.append("file", file, file.name)
    if (meta?.title) formData.append("title", meta.title)
    if (meta?.alt_text) formData.append("alt_text", meta.alt_text)
    return requestJson<WpMediaItem>("/wp-json/wp/v2/media", {
      method: "POST",
      body: formData
    })
  },

  updateMedia: (
    id: number,
    payload: {
      readonly title?: string | undefined
      readonly alt_text?: string | undefined
      readonly caption?: string | undefined
      readonly description?: string | undefined
    }
  ): Effect.Effect<WpMediaItem, WpApiError> =>
    requestJson<WpMediaItem>(`/wp-json/wp/v2/media/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  deleteMedia: (id: number): Effect.Effect<unknown, WpApiError> =>
    requestJson<unknown>(`/wp-json/wp/v2/media/${id}?force=true`, { method: "DELETE" }),

  // --- Taxonomies (Categories & Tags) ---
  listTerms: (
    taxonomy: "category" | "post_tag",
    search?: string
  ): Effect.Effect<ReadonlyArray<WpTerm>, WpApiError> => {
    const endpoint = taxonomy === "post_tag" ? "/wp-json/wp/v2/tags" : "/wp-json/wp/v2/categories"
    const q = buildQuery({ per_page: 100, search })
    return requestJson<ReadonlyArray<WpTerm>>(`${endpoint}${q}`)
  },

  createTerm: (
    taxonomy: "category" | "post_tag",
    payload: {
      readonly name: string
      readonly slug?: string | undefined
      readonly description?: string | undefined
      readonly parent?: number | undefined
    }
  ): Effect.Effect<WpTerm, WpApiError> => {
    const endpoint = taxonomy === "post_tag" ? "/wp-json/wp/v2/tags" : "/wp-json/wp/v2/categories"
    return requestJson<WpTerm>(endpoint, {
      method: "POST",
      body: JSON.stringify(payload)
    })
  },

  updateTerm: (
    taxonomy: "category" | "post_tag",
    id: number,
    payload: {
      readonly name?: string | undefined
      readonly slug?: string | undefined
      readonly description?: string | undefined
      readonly parent?: number | undefined
    }
  ): Effect.Effect<WpTerm, WpApiError> => {
    const endpoint = taxonomy === "post_tag" ? "/wp-json/wp/v2/tags" : "/wp-json/wp/v2/categories"
    return requestJson<WpTerm>(`${endpoint}/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    })
  },

  deleteTerm: (taxonomy: "category" | "post_tag", id: number): Effect.Effect<unknown, WpApiError> => {
    const endpoint = taxonomy === "post_tag" ? "/wp-json/wp/v2/tags" : "/wp-json/wp/v2/categories"
    return requestJson<unknown>(`${endpoint}/${id}?force=true`, { method: "DELETE" })
  },

  // --- Comments ---
  listComments: (params: {
    readonly status?: string | undefined
    readonly search?: string | undefined
    readonly perPage?: number | undefined
  }): Effect.Effect<PaginatedResult<WpComment>, WpApiError> => {
    const q = buildQuery({
      context: "edit",
      status: params.status && params.status !== "all" ? params.status : "any",
      search: params.search,
      per_page: params.perPage ?? 30
    })
    return requestPaginated<WpComment>(`/wp-json/wp/v2/comments${q}`)
  },

  updateComment: (
    id: number,
    payload: { readonly status?: string | undefined; readonly content?: string | undefined }
  ): Effect.Effect<WpComment, WpApiError> =>
    requestJson<WpComment>(`/wp-json/wp/v2/comments/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  replyComment: (payload: {
    readonly post: number
    readonly parent: number
    readonly content: string
  }): Effect.Effect<WpComment, WpApiError> =>
    requestJson<WpComment>("/wp-json/wp/v2/comments", {
      method: "POST",
      body: JSON.stringify(payload)
    }),

  deleteComment: (id: number, force = false): Effect.Effect<unknown, WpApiError> =>
    requestJson<unknown>(`/wp-json/wp/v2/comments/${id}${force ? "?force=true" : ""}`, {
      method: "DELETE"
    }),

  // --- Themes & Site Editor ---
  listThemes: (): Effect.Effect<ReadonlyArray<WpTheme>, WpApiError> =>
    requestJson<ReadonlyArray<WpTheme>>("/wp-json/wp/v2/themes"),

  activateTheme: (stylesheet: string): Effect.Effect<unknown, WpApiError> =>
    requestJson<unknown>("/wp-json/wp-cf/v1/themes/activate", {
      method: "POST",
      body: JSON.stringify({ stylesheet })
    }),

  uploadThemeZip: (file: File): Effect.Effect<unknown, WpApiError> => {
    const formData = new FormData()
    formData.append("theme", file, file.name)
    formData.append("file", file, file.name)
    return requestJson<unknown>("/wp-json/wp-cf/v1/themes/upload", {
      method: "POST",
      body: formData
    })
  },

  listTemplates: (): Effect.Effect<ReadonlyArray<WpTemplate>, WpApiError> =>
    requestJson<ReadonlyArray<WpTemplate>>("/wp-json/wp/v2/templates?context=edit"),

  updateTemplate: (
    id: string,
    payload: { readonly content: string; readonly title?: string | undefined }
  ): Effect.Effect<WpTemplate, WpApiError> =>
    requestJson<WpTemplate>(`/wp-json/wp/v2/templates/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  listTemplateParts: (): Effect.Effect<ReadonlyArray<WpTemplate>, WpApiError> =>
    requestJson<ReadonlyArray<WpTemplate>>("/wp-json/wp/v2/template-parts?context=edit"),

  updateTemplatePart: (
    id: string,
    payload: { readonly content: string; readonly title?: string | undefined }
  ): Effect.Effect<WpTemplate, WpApiError> =>
    requestJson<WpTemplate>(`/wp-json/wp/v2/template-parts/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  getGlobalStyles: (themeSlug: string): Effect.Effect<WpGlobalStyles, WpApiError> =>
    requestJson<WpGlobalStyles>(
      `/wp-json/wp/v2/global-styles/themes/${encodeURIComponent(themeSlug)}`
    ).pipe(
      Effect.catch(() =>
        requestJson<ReadonlyArray<WpGlobalStyles>>("/wp-json/wp/v2/global-styles").pipe(
          Effect.map((list) => list[0] ?? { id: "global-styles", settings: {}, styles: {} })
        )
      )
    ),

  updateGlobalStyles: (
    id: string | number,
    payload: {
      readonly settings?: Record<string, unknown> | undefined
      readonly styles?: Record<string, unknown> | undefined
    }
  ): Effect.Effect<WpGlobalStyles, WpApiError> =>
    requestJson<WpGlobalStyles>(`/wp-json/wp/v2/global-styles/${encodeURIComponent(String(id))}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  listNavigations: (): Effect.Effect<ReadonlyArray<WpNavigation>, WpApiError> =>
    requestJson<ReadonlyArray<WpNavigation>>("/wp-json/wp/v2/navigation?context=edit"),

  updateNavigation: (
    id: number,
    payload: { readonly title?: string | undefined; readonly content: string }
  ): Effect.Effect<WpNavigation, WpApiError> =>
    requestJson<WpNavigation>(`/wp-json/wp/v2/navigation/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  createNavigation: (payload: {
    readonly title: string
    readonly content: string
    readonly status?: string | undefined
  }): Effect.Effect<WpNavigation, WpApiError> =>
    requestJson<WpNavigation>("/wp-json/wp/v2/navigation", {
      method: "POST",
      body: JSON.stringify({ status: "publish", ...payload })
    }),

  // --- Users & Application Passwords ---
  listUsers: (params?: {
    readonly search?: string | undefined
    readonly roles?: string | undefined
  }): Effect.Effect<ReadonlyArray<WpUserMe>, WpApiError> => {
    const q = buildQuery({ context: "edit", search: params?.search, roles: params?.roles, per_page: 50 })
    return requestJson<ReadonlyArray<WpUserMe>>(`/wp-json/wp/v2/users${q}`)
  },

  createUser: (payload: {
    readonly username: string
    readonly email: string
    readonly password: string
    readonly first_name?: string | undefined
    readonly last_name?: string | undefined
    readonly url?: string | undefined
    readonly roles?: ReadonlyArray<string> | undefined
  }): Effect.Effect<WpUserMe, WpApiError> =>
    requestJson<WpUserMe>("/wp-json/wp/v2/users", {
      method: "POST",
      body: JSON.stringify(payload)
    }),

  deleteUser: (id: number, reassign = 1): Effect.Effect<unknown, WpApiError> =>
    requestJson<unknown>(`/wp-json/wp/v2/users/${id}?force=true&reassign=${reassign}`, {
      method: "DELETE"
    }),

  getMe: (): Effect.Effect<WpUserMe, WpApiError> =>
    requestJson<WpUserMe>("/wp-json/wp/v2/users/me?context=edit"),

  updateMe: (payload: {
    readonly name?: string | undefined
    readonly first_name?: string | undefined
    readonly last_name?: string | undefined
    readonly email?: string | undefined
    readonly url?: string | undefined
    readonly description?: string | undefined
    readonly password?: string | undefined
  }): Effect.Effect<WpUserMe, WpApiError> =>
    requestJson<WpUserMe>("/wp-json/wp/v2/users/me", {
      method: "PUT",
      body: JSON.stringify(payload)
    }),

  listApplicationPasswords: (): Effect.Effect<ReadonlyArray<WpApplicationPassword>, WpApiError> =>
    requestJson<ReadonlyArray<WpApplicationPassword>>("/wp-json/wp/v2/users/me/application-passwords"),

  createApplicationPassword: (name: string): Effect.Effect<WpApplicationPassword, WpApiError> =>
    requestJson<WpApplicationPassword>("/wp-json/wp/v2/users/me/application-passwords", {
      method: "POST",
      body: JSON.stringify({ name })
    }),

  revokeApplicationPassword: (uuid: string): Effect.Effect<unknown, WpApiError> =>
    requestJson<unknown>(
      `/wp-json/wp/v2/users/me/application-passwords/${encodeURIComponent(uuid)}`,
      { method: "DELETE" }
    ),

  // --- Tools (WXR Import / Export & 60-Second Migration) ---
  importWxr: (xmlContent: string): Effect.Effect<Record<string, unknown>, WpApiError> =>
    requestJson<Record<string, unknown>>("/wp-json/wp-cf/v1/wxr/import", {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: xmlContent
    }),

  analyzeMigration: (input: {
    readonly wxrXml?: string | undefined
    readonly acfJson?: string | undefined
  }): Effect.Effect<MigrationAnalyzeResponse, WpApiError> =>
    requestJson<MigrationAnalyzeResponse>("/wp-json/wp-cf/v1/migrate/analyze", {
      method: "POST",
      body: JSON.stringify({
        ...(input.wxrXml?.trim() ? { wxrXml: input.wxrXml } : {}),
        ...(input.acfJson?.trim() ? { acfJson: input.acfJson } : {})
      })
    }),

  executeMigration: (input: {
    readonly wxrXml?: string | undefined
    readonly acfJson?: string | undefined
    readonly options?: MigrationExecuteOptions | undefined
  }): Effect.Effect<MigrationExecuteResponse, WpApiError> =>
    requestJson<MigrationExecuteResponse>("/wp-json/wp-cf/v1/migrate/execute", {
      method: "POST",
      body: JSON.stringify({
        ...(input.wxrXml?.trim() ? { wxrXml: input.wxrXml } : {}),
        ...(input.acfJson?.trim() ? { acfJson: input.acfJson } : {}),
        ...(input.options !== undefined ? { options: input.options } : {})
      })
    }),

  // --- Settings ---
  getSettings: (): Effect.Effect<WpSettings, WpApiError> =>
    requestJson<WpSettings>("/wp-json/wp/v2/settings"),

  updateSettings: (payload: Partial<WpSettings>): Effect.Effect<WpSettings, WpApiError> =>
    requestJson<WpSettings>("/wp-json/wp/v2/settings", {
      method: "POST",
      body: JSON.stringify(payload)
    }),

  // --- URL Search & Replace ---
  searchReplace: (input: {
    readonly from: string
    readonly to: string
    readonly dryRun?: boolean | undefined
  }): Effect.Effect<SearchReplaceResult, WpApiError> =>
    requestJson<SearchReplaceResult>("/wp-json/wp-cf/v1/tools/search-replace", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  // --- ACF Registry (`/wp-json/wp-cf/v1/acf/*`) ---
  getAcfRegistry: (): Effect.Effect<AcfRegistry, WpApiError> =>
    requestJson<AcfRegistry>("/wp-json/wp-cf/v1/acf/registry"),

  upsertCustomPostType: (
    cpt: CustomPostTypeDef
  ): Effect.Effect<{ readonly ok: true; readonly postType: CustomPostTypeDef }, WpApiError> =>
    requestJson<{ readonly ok: true; readonly postType: CustomPostTypeDef }>(
      "/wp-json/wp-cf/v1/acf/post-types",
      { method: "POST", body: JSON.stringify(cpt) }
    ),

  deleteCustomPostType: (slug: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/acf/post-types/${encodeURIComponent(slug)}`,
      { method: "DELETE" }
    ),

  upsertCustomTaxonomy: (
    tax: CustomTaxonomyDef
  ): Effect.Effect<{ readonly ok: true; readonly taxonomy: CustomTaxonomyDef }, WpApiError> =>
    requestJson<{ readonly ok: true; readonly taxonomy: CustomTaxonomyDef }>(
      "/wp-json/wp-cf/v1/acf/taxonomies",
      { method: "POST", body: JSON.stringify(tax) }
    ),

  deleteCustomTaxonomy: (slug: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/acf/taxonomies/${encodeURIComponent(slug)}`,
      { method: "DELETE" }
    ),

  upsertFieldGroup: (
    group: Omit<AcfFieldGroupDef, "id"> & { readonly id?: string | undefined }
  ): Effect.Effect<{ readonly ok: true; readonly fieldGroup: AcfFieldGroupDef }, WpApiError> => {
    const endpoint = group.id
      ? `/wp-json/wp-cf/v1/acf/field-groups/${encodeURIComponent(group.id)}`
      : "/wp-json/wp-cf/v1/acf/field-groups"
    return requestJson<{ readonly ok: true; readonly fieldGroup: AcfFieldGroupDef }>(endpoint, {
      method: group.id ? "PUT" : "POST",
      body: JSON.stringify(group)
    })
  },

  deleteFieldGroup: (id: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/acf/field-groups/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),

  // --- Platform Hub (`/wp-json/wp-cf/v1/platform/*`) ---
  getPlatformFeatures: (): Effect.Effect<PlatformFeatureFlags, WpApiError> =>
    requestJson<{ readonly features: PlatformFeatureFlags }>("/wp-json/wp-cf/v1/platform/features").pipe(
      Effect.map((r) => r.features)
    ),

  updatePlatformFeatures: (
    patch: Partial<PlatformFeatureFlags>
  ): Effect.Effect<PlatformFeatureFlags, WpApiError> =>
    requestJson<{ readonly features: PlatformFeatureFlags }>("/wp-json/wp-cf/v1/platform/features", {
      method: "PUT",
      body: JSON.stringify(patch)
    }).pipe(Effect.map((r) => r.features)),

  listRedirects: (): Effect.Effect<ReadonlyArray<EdgeRedirectRule>, WpApiError> =>
    requestJson<{ readonly rules: ReadonlyArray<EdgeRedirectRule> }>("/wp-json/wp-cf/v1/platform/redirects").pipe(
      Effect.map((r) => r.rules)
    ),

  createRedirect: (input: {
    readonly matchType: RedirectMatchType
    readonly sourcePattern: string
    readonly targetUrl: string
    readonly statusCode: RedirectStatusCode
    readonly preserveQuery?: boolean | undefined
    readonly note?: string | undefined
  }): Effect.Effect<EdgeRedirectRule, WpApiError> =>
    requestJson<{ readonly rule: EdgeRedirectRule }>("/wp-json/wp-cf/v1/platform/redirects", {
      method: "POST",
      body: JSON.stringify(input)
    }).pipe(Effect.map((r) => r.rule)),

  deleteRedirect: (id: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/platform/redirects/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),

  getSecurityPolicy: (): Effect.Effect<EdgeSecurityPolicy, WpApiError> =>
    requestJson<{ readonly security: EdgeSecurityPolicy }>("/wp-json/wp-cf/v1/platform/security").pipe(
      Effect.map((r) => r.security)
    ),

  updateSecurityPolicy: (
    patch: Partial<Omit<EdgeSecurityPolicy, "version">>
  ): Effect.Effect<EdgeSecurityPolicy, WpApiError> =>
    requestJson<{ readonly security: EdgeSecurityPolicy }>("/wp-json/wp-cf/v1/platform/security", {
      method: "PUT",
      body: JSON.stringify(patch)
    }).pipe(Effect.map((r) => r.security)),

  listFormSubmissions: (slug?: string): Effect.Effect<ReadonlyArray<StoredFormSubmission>, WpApiError> => {
    const q = buildQuery({ slug, limit: 100 })
    return requestJson<{ readonly submissions: ReadonlyArray<StoredFormSubmission> }>(
      `/wp-json/wp-cf/v1/platform/forms/submissions${q}`
    ).pipe(Effect.map((r) => r.submissions))
  },

  deleteFormSubmission: (id: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/platform/forms/submissions/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),

  getPostSeo: (postId: number): Effect.Effect<PostSeoMeta, WpApiError> =>
    requestJson<{ readonly seo: PostSeoMeta }>(`/wp-json/wp-cf/v1/platform/seo/post/${postId}`).pipe(
      Effect.map((r) => r.seo)
    ),

  updatePostSeo: (postId: number, patch: PostSeoMeta): Effect.Effect<PostSeoMeta, WpApiError> =>
    requestJson<{ readonly seo: PostSeoMeta }>(`/wp-json/wp-cf/v1/platform/seo/post/${postId}`, {
      method: "PUT",
      body: JSON.stringify(patch)
    }).pipe(Effect.map((r) => r.seo)),

  getCodeInjection: (): Effect.Effect<SiteCodeInjectionConfig, WpApiError> =>
    requestJson<{ readonly codeInjection: SiteCodeInjectionConfig }>(
      "/wp-json/wp-cf/v1/platform/code-injection"
    ).pipe(Effect.map((r) => r.codeInjection)),

  updateCodeInjection: (
    patch: SiteCodeInjectionConfig
  ): Effect.Effect<SiteCodeInjectionConfig, WpApiError> =>
    requestJson<{ readonly codeInjection: SiteCodeInjectionConfig }>(
      "/wp-json/wp-cf/v1/platform/code-injection",
      { method: "PUT", body: JSON.stringify(patch) }
    ).pipe(Effect.map((r) => r.codeInjection)),

  getCookieBanner: (): Effect.Effect<SiteCookieBannerConfig, WpApiError> =>
    requestJson<{ readonly cookieBanner: SiteCookieBannerConfig }>(
      "/wp-json/wp-cf/v1/platform/cookie-banner"
    ).pipe(Effect.map((r) => r.cookieBanner)),

  updateCookieBanner: (
    patch: Partial<SiteCookieBannerConfig>
  ): Effect.Effect<SiteCookieBannerConfig, WpApiError> =>
    requestJson<{ readonly cookieBanner: SiteCookieBannerConfig }>(
      "/wp-json/wp-cf/v1/platform/cookie-banner",
      { method: "PUT", body: JSON.stringify(patch) }
    ).pipe(Effect.map((r) => r.cookieBanner)),

  getEmailConfig: (): Effect.Effect<PublicEmailDeliveryConfig, WpApiError> =>
    requestJson<{ readonly email: PublicEmailDeliveryConfig }>("/wp-json/wp-cf/v1/platform/email").pipe(
      Effect.map((r) => r.email)
    ),

  updateEmailConfig: (patch: {
    readonly provider?: EmailProvider | undefined
    readonly fromEmail?: string | undefined
    readonly fromName?: string | undefined
    readonly apiKey?: string | undefined
    readonly webhookUrl?: string | undefined
    readonly notifyEmail?: string | undefined
  }): Effect.Effect<PublicEmailDeliveryConfig, WpApiError> =>
    requestJson<{ readonly email: PublicEmailDeliveryConfig }>("/wp-json/wp-cf/v1/platform/email", {
      method: "PUT",
      body: JSON.stringify(patch)
    }).pipe(Effect.map((r) => r.email)),

  sendTestEmail: (to?: string): Effect.Effect<Record<string, unknown>, WpApiError> =>
    requestJson<Record<string, unknown>>("/wp-json/wp-cf/v1/platform/email/test", {
      method: "POST",
      body: JSON.stringify(to ? { to } : {})
    }),

  // ---- Tier-1 WASM Plugins (`/wp-json/wp-cf/v1/plugins*`) ----

  listPlugins: (): Effect.Effect<PluginsListResponse, WpApiError> =>
    requestJson<PluginsListResponse>("/wp-json/wp-cf/v1/plugins"),

  installCatalogPlugin: (slug: string): Effect.Effect<InstalledPluginWire, WpApiError> =>
    requestJson<{ readonly plugin?: InstalledPluginWire } & Partial<InstalledPluginWire>>(
      "/wp-json/wp-cf/v1/plugins/install-catalog",
      {
        method: "POST",
        body: JSON.stringify({ slug })
      }
    ).pipe(Effect.map((r) => (r.plugin ?? (r as InstalledPluginWire)))),

  uploadPluginZip: (file: File): Effect.Effect<InstalledPluginWire, WpApiError> => {
    const formData = new FormData()
    formData.append("file", file, file.name)
    return requestJson<{ readonly plugin?: InstalledPluginWire } & Partial<InstalledPluginWire>>(
      "/wp-json/wp-cf/v1/plugins/upload",
      {
        method: "POST",
        body: formData
      }
    ).pipe(Effect.map((r) => (r.plugin ?? (r as InstalledPluginWire))))
  },

  installWalrusPlugin: (input: {
    readonly blobId: string
    readonly network: "mainnet" | "testnet"
  }): Effect.Effect<WalrusInstallResponse, WpApiError> =>
    requestJson<WalrusInstallResponse>("/wp-json/wp-cf/v1/plugins/install-walrus", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  activatePlugin: (
    slug: string,
    approvedGrants: ReadonlyArray<PluginCapability>
  ): Effect.Effect<InstalledPluginWire, WpApiError> =>
    requestJson<{ readonly plugin?: InstalledPluginWire } & Partial<InstalledPluginWire>>(
      `/wp-json/wp-cf/v1/plugins/${encodeURIComponent(slug)}/activate`,
      {
        method: "POST",
        body: JSON.stringify({ approvedGrants })
      }
    ).pipe(Effect.map((r) => (r.plugin ?? (r as InstalledPluginWire)))),

  deactivatePlugin: (slug: string): Effect.Effect<InstalledPluginWire, WpApiError> =>
    requestJson<{ readonly plugin?: InstalledPluginWire } & Partial<InstalledPluginWire>>(
      `/wp-json/wp-cf/v1/plugins/${encodeURIComponent(slug)}/deactivate`,
      { method: "POST" }
    ).pipe(Effect.map((r) => (r.plugin ?? (r as InstalledPluginWire)))),

  deletePlugin: (slug: string): Effect.Effect<{ readonly ok: true }, WpApiError> =>
    requestJson<{ readonly ok: true }>(
      `/wp-json/wp-cf/v1/plugins/${encodeURIComponent(slug)}`,
      { method: "DELETE" }
    ),

  getPluginUi: (slug: string, page?: string): Effect.Effect<PluginUiResponse, WpApiError> => {
    const q = buildQuery({ page })
    return requestJson<{
      readonly screen: unknown
      readonly toast?: PluginUiToast
      readonly fuelUsed?: number
      readonly durationMs?: number
    }>(`/wp-json/wp-cf/v1/plugins/${encodeURIComponent(slug)}/ui${q}`).pipe(
      Effect.flatMap((res) =>
        decodePluginUiScreenEffect(res.screen).pipe(
          Effect.mapError(
            () =>
              new WpApiError({
                status: 422,
                code: "invalid_plugin_ui_schema",
                message: "Plugin returned an invalid UI AST that failed PluginUiScreenSchema validation."
              })
          ),
          Effect.map((screen): PluginUiResponse => {
            const screenToast = "toast" in screen ? screen.toast : undefined
            const resolvedToast = res.toast ?? screenToast
            return {
              screen,
              ...(resolvedToast !== undefined ? { toast: resolvedToast } : {}),
              fuelUsed: typeof res.fuelUsed === "number" ? res.fuelUsed : 0,
              durationMs: typeof res.durationMs === "number" ? res.durationMs : 0
            }
          })
        )
      )
    )
  },

  runPluginAction: (
    slug: string,
    payload: {
      readonly page?: string | undefined
      readonly actionId: string
      readonly values: Readonly<Record<string, string>>
    }
  ): Effect.Effect<PluginUiResponse, WpApiError> =>
    requestJson<{
      readonly screen: unknown
      readonly toast?: PluginUiToast
      readonly fuelUsed?: number
      readonly durationMs?: number
    }>(`/wp-json/wp-cf/v1/plugins/${encodeURIComponent(slug)}/action`, {
      method: "POST",
      body: JSON.stringify({
        ...(payload.page ? { page: payload.page } : {}),
        actionId: payload.actionId,
        values: payload.values
      })
    }).pipe(
      Effect.flatMap((res) =>
        decodePluginUiScreenEffect(res.screen).pipe(
          Effect.mapError(
            () =>
              new WpApiError({
                status: 422,
                code: "invalid_plugin_ui_schema",
                message: "Plugin action returned an invalid UI AST that failed PluginUiScreenSchema validation."
              })
          ),
          Effect.map((screen): PluginUiResponse => {
            const screenToast = "toast" in screen ? screen.toast : undefined
            const resolvedToast = res.toast ?? screenToast
            return {
              screen,
              ...(resolvedToast !== undefined ? { toast: resolvedToast } : {}),
              fuelUsed: typeof res.fuelUsed === "number" ? res.fuelUsed : 0,
              durationMs: typeof res.durationMs === "number" ? res.durationMs : 0
            }
          })
        )
      )
    )
}
