import { Query } from "@effect/ui"
import { Effect, Layer, Schema } from "effect"
import type { PluginsListResponse, PluginUiResponse } from "#lib/plugin-ui"
import { wpApi, type WpApiError } from "#lib/wp-api"
import {
  type AcfRegistry,
  type EdgeRedirectRule,
  type EdgeSecurityPolicy,
  type PaginatedResult,
  type PlatformFeatureFlags,
  type PublicEmailDeliveryConfig,
  type ShardsOverview,
  type SiteCodeInjectionConfig,
  type SiteCookieBannerConfig,
  type SiteStatus,
  type StoredFormSubmission,
  typedJson,
  type WpApplicationPassword,
  type WpComment,
  type WpGlobalStyles,
  type WpMediaItem,
  type WpNavigation,
  type WpPost,
  type WpRevision,
  type WpSettings,
  type WpTemplate,
  type WpTerm,
  type WpTheme,
  type WpUserMe
} from "#lib/wp-types"

// ---------------------------------------------------------------------------
// Query Invalidation Tags
// ---------------------------------------------------------------------------

export const StatusTag = Query.Tag("wp/status")
export const PostsTag = Query.Tag("wp/posts")
export const MediaTag = Query.Tag("wp/media")
export const TermsTag = Query.Tag("wp/terms")
export const CommentsTag = Query.Tag("wp/comments")
export const UsersTag = Query.Tag("wp/users")
export const SettingsTag = Query.Tag("wp/settings")
export const ThemesTag = Query.Tag("wp/themes")
export const TemplatesTag = Query.Tag("wp/templates")
export const GlobalStylesTag = Query.Tag("wp/global-styles")
export const NavigationTag = Query.Tag("wp/navigation")
export const RevisionsTag = Query.Tag("wp/revisions")
export const AppPasswordsTag = Query.Tag("wp/app-passwords")
export const ShardsTag = Query.Tag("wp/shards")
export const AcfTag = Query.Tag("wp/acf")
export const PlatformFeaturesTag = Query.Tag("wp/platform-features")
export const RedirectsTag = Query.Tag("wp/platform-redirects")
export const SecurityTag = Query.Tag("wp/platform-security")
export const FormsTag = Query.Tag("wp/platform-forms")
export const CodeInjectionTag = Query.Tag("wp/platform-code-injection")
export const CookieBannerTag = Query.Tag("wp/platform-cookie-banner")
export const EmailTag = Query.Tag("wp/platform-email")
export const PluginsTag = Query.Tag("wp/plugins")
export const PluginUiTag = Query.Tag("wp/plugin-ui")

export const WpQueryErrorSchema = Schema.Struct({
  message: Schema.String,
  status: Schema.optional(Schema.Number),
  code: Schema.optional(Schema.String)
})
export type WpQueryError = typeof WpQueryErrorSchema.Type

function mapApiError<A>(eff: Effect.Effect<A, WpApiError>): Effect.Effect<A, WpQueryError> {
  return eff.pipe(
    Effect.mapError((err): WpQueryError => ({
      message: err.message,
      status: err.status,
      code: err.code
    }))
  )
}

// ---------------------------------------------------------------------------
// Effect UI Query Services
// ---------------------------------------------------------------------------

export class SiteStatusQuery extends Query.Service<SiteStatusQuery>()("wp/SiteStatus", {
  success: typedJson<SiteStatus>(),
  error: WpQueryErrorSchema,
  staleTime: "10 seconds",
  tags: [StatusTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getStatus()))
}

export class PostsListQuery extends Query.Service<PostsListQuery>()("wp/PostsList", {
  args: {
    postType: Schema.String,
    restBase: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    search: Schema.optional(Schema.String),
    categories: Schema.optional(Schema.String),
    page: Schema.optional(Schema.Number),
    perPage: Schema.optional(Schema.Number)
  },
  success: typedJson<PaginatedResult<WpPost>>(),
  error: WpQueryErrorSchema,
  staleTime: "10 seconds",
  tags: [PostsTag]
}) {
  static readonly layer = this.toLayer((args) => mapApiError(wpApi.listPosts(args)))
}

export class PostDetailQuery extends Query.Service<PostDetailQuery>()("wp/PostDetail", {
  args: {
    id: Schema.Number,
    postType: Schema.String,
    restBase: Schema.optional(Schema.String)
  },
  success: typedJson<WpPost>(),
  error: WpQueryErrorSchema,
  staleTime: "5 seconds",
  tags: [PostsTag]
}) {
  static readonly layer = this.toLayer(({ id, postType, restBase }) =>
    mapApiError(wpApi.getPost(id, postType, restBase))
  )
}

export class PostRevisionsQuery extends Query.Service<PostRevisionsQuery>()("wp/PostRevisions", {
  args: {
    id: Schema.Number,
    postType: Schema.String,
    restBase: Schema.optional(Schema.String)
  },
  success: typedJson<ReadonlyArray<WpRevision>>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [RevisionsTag]
}) {
  static readonly layer = this.toLayer(({ id, postType, restBase }) =>
    mapApiError(wpApi.listRevisions(postType, id, restBase))
  )
}

export class MediaListQuery extends Query.Service<MediaListQuery>()("wp/MediaList", {
  args: {
    search: Schema.optional(Schema.String),
    page: Schema.optional(Schema.Number),
    perPage: Schema.optional(Schema.Number)
  },
  success: typedJson<PaginatedResult<WpMediaItem>>(),
  error: WpQueryErrorSchema,
  staleTime: "10 seconds",
  tags: [MediaTag]
}) {
  static readonly layer = this.toLayer((args) => mapApiError(wpApi.listMedia(args)))
}

export class TermsListQuery extends Query.Service<TermsListQuery>()("wp/TermsList", {
  args: {
    taxonomy: Schema.Literals(["category", "post_tag"]),
    search: Schema.optional(Schema.String)
  },
  success: typedJson<ReadonlyArray<WpTerm>>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [TermsTag]
}) {
  static readonly layer = this.toLayer(({ taxonomy, search }) =>
    mapApiError(wpApi.listTerms(taxonomy, search))
  )
}

export class CommentsListQuery extends Query.Service<CommentsListQuery>()("wp/CommentsList", {
  args: {
    status: Schema.optional(Schema.String),
    search: Schema.optional(Schema.String),
    perPage: Schema.optional(Schema.Number)
  },
  success: typedJson<PaginatedResult<WpComment>>(),
  error: WpQueryErrorSchema,
  staleTime: "10 seconds",
  tags: [CommentsTag]
}) {
  static readonly layer = this.toLayer((args) => mapApiError(wpApi.listComments(args)))
}

export class UsersListQuery extends Query.Service<UsersListQuery>()("wp/UsersList", {
  args: {
    search: Schema.optional(Schema.String),
    roles: Schema.optional(Schema.String)
  },
  success: typedJson<ReadonlyArray<WpUserMe>>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [UsersTag]
}) {
  static readonly layer = this.toLayer((args) => mapApiError(wpApi.listUsers(args)))
}

export class CurrentUserQuery extends Query.Service<CurrentUserQuery>()("wp/CurrentUser", {
  success: typedJson<WpUserMe>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [UsersTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getMe()))
}

export class ApplicationPasswordsQuery extends Query.Service<ApplicationPasswordsQuery>()(
  "wp/ApplicationPasswords",
  {
    success: typedJson<ReadonlyArray<WpApplicationPassword>>(),
    error: WpQueryErrorSchema,
    staleTime: "15 seconds",
    tags: [AppPasswordsTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listApplicationPasswords()))
}

export class SettingsQuery extends Query.Service<SettingsQuery>()("wp/Settings", {
  success: typedJson<WpSettings>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [SettingsTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getSettings()))
}

export class ThemesListQuery extends Query.Service<ThemesListQuery>()("wp/ThemesList", {
  success: typedJson<ReadonlyArray<WpTheme>>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [ThemesTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listThemes()))
}

export class TemplatesListQuery extends Query.Service<TemplatesListQuery>()("wp/TemplatesList", {
  success: typedJson<ReadonlyArray<WpTemplate>>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [TemplatesTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listTemplates()))
}

export class TemplatePartsListQuery extends Query.Service<TemplatePartsListQuery>()(
  "wp/TemplatePartsList",
  {
    success: typedJson<ReadonlyArray<WpTemplate>>(),
    error: WpQueryErrorSchema,
    staleTime: "15 seconds",
    tags: [TemplatesTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listTemplateParts()))
}

export class GlobalStylesQuery extends Query.Service<GlobalStylesQuery>()("wp/GlobalStyles", {
  args: { themeSlug: Schema.String },
  success: typedJson<WpGlobalStyles>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [GlobalStylesTag]
}) {
  static readonly layer = this.toLayer(({ themeSlug }) =>
    mapApiError(wpApi.getGlobalStyles(themeSlug))
  )
}

export class NavigationsListQuery extends Query.Service<NavigationsListQuery>()(
  "wp/NavigationsList",
  {
    success: typedJson<ReadonlyArray<WpNavigation>>(),
    error: WpQueryErrorSchema,
    staleTime: "15 seconds",
    tags: [NavigationTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listNavigations()))
}

export class ShardsQuery extends Query.Service<ShardsQuery>()("wp/Shards", {
  success: typedJson<ShardsOverview>(),
  error: WpQueryErrorSchema,
  staleTime: "5 seconds",
  tags: [ShardsTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getShards()))
}

export class AcfRegistryQuery extends Query.Service<AcfRegistryQuery>()("wp/AcfRegistry", {
  success: typedJson<AcfRegistry>(),
  error: WpQueryErrorSchema,
  staleTime: "15 seconds",
  tags: [AcfTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getAcfRegistry()))
}

export class PlatformFeaturesQuery extends Query.Service<PlatformFeaturesQuery>()(
  "wp/PlatformFeatures",
  {
    success: typedJson<PlatformFeatureFlags>(),
    error: WpQueryErrorSchema,
    staleTime: "10 seconds",
    tags: [PlatformFeaturesTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getPlatformFeatures()))
}

export class PlatformRedirectsQuery extends Query.Service<PlatformRedirectsQuery>()(
  "wp/PlatformRedirects",
  {
    success: typedJson<ReadonlyArray<EdgeRedirectRule>>(),
    error: WpQueryErrorSchema,
    staleTime: "5 seconds",
    tags: [RedirectsTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listRedirects()))
}

export class PlatformSecurityQuery extends Query.Service<PlatformSecurityQuery>()(
  "wp/PlatformSecurity",
  {
    success: typedJson<EdgeSecurityPolicy>(),
    error: WpQueryErrorSchema,
    staleTime: "10 seconds",
    tags: [SecurityTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getSecurityPolicy()))
}

export class PlatformFormSubmissionsQuery extends Query.Service<PlatformFormSubmissionsQuery>()(
  "wp/PlatformFormSubmissions",
  {
    args: { slug: Schema.optional(Schema.String) },
    success: typedJson<ReadonlyArray<StoredFormSubmission>>(),
    error: WpQueryErrorSchema,
    staleTime: "5 seconds",
    tags: [FormsTag]
  }
) {
  static readonly layer = this.toLayer(({ slug }) =>
    mapApiError(wpApi.listFormSubmissions(slug))
  )
}

export class PlatformCodeInjectionQuery extends Query.Service<PlatformCodeInjectionQuery>()(
  "wp/PlatformCodeInjection",
  {
    success: typedJson<SiteCodeInjectionConfig>(),
    error: WpQueryErrorSchema,
    staleTime: "10 seconds",
    tags: [CodeInjectionTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getCodeInjection()))
}

export class PlatformCookieBannerQuery extends Query.Service<PlatformCookieBannerQuery>()(
  "wp/PlatformCookieBanner",
  {
    success: typedJson<SiteCookieBannerConfig>(),
    error: WpQueryErrorSchema,
    staleTime: "10 seconds",
    tags: [CookieBannerTag]
  }
) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getCookieBanner()))
}

export class PlatformEmailQuery extends Query.Service<PlatformEmailQuery>()("wp/PlatformEmail", {
  success: typedJson<PublicEmailDeliveryConfig>(),
  error: WpQueryErrorSchema,
  staleTime: "10 seconds",
  tags: [EmailTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.getEmailConfig()))
}

export class PluginsListQuery extends Query.Service<PluginsListQuery>()("wp/PluginsList", {
  success: typedJson<PluginsListResponse>(),
  error: WpQueryErrorSchema,
  staleTime: "5 seconds",
  tags: [PluginsTag]
}) {
  static readonly layer = this.toLayer(() => mapApiError(wpApi.listPlugins()))
}

export class PluginUiQuery extends Query.Service<PluginUiQuery>()("wp/PluginUi", {
  args: {
    slug: Schema.String,
    page: Schema.optional(Schema.String)
  },
  success: typedJson<PluginUiResponse>(),
  error: WpQueryErrorSchema,
  staleTime: "0 seconds",
  tags: [PluginUiTag]
}) {
  static readonly layer = this.toLayer(({ slug, page }) =>
    mapApiError(wpApi.getPluginUi(slug, page))
  )
}

export const WpQueriesLive = Layer.mergeAll(
  SiteStatusQuery.layer,
  PostsListQuery.layer,
  PostDetailQuery.layer,
  PostRevisionsQuery.layer,
  MediaListQuery.layer,
  TermsListQuery.layer,
  CommentsListQuery.layer,
  UsersListQuery.layer,
  CurrentUserQuery.layer,
  ApplicationPasswordsQuery.layer,
  SettingsQuery.layer,
  ThemesListQuery.layer,
  TemplatesListQuery.layer,
  TemplatePartsListQuery.layer,
  GlobalStylesQuery.layer,
  NavigationsListQuery.layer,
  ShardsQuery.layer,
  AcfRegistryQuery.layer,
  PlatformFeaturesQuery.layer,
  PlatformRedirectsQuery.layer,
  PlatformSecurityQuery.layer,
  PlatformFormSubmissionsQuery.layer,
  PlatformCodeInjectionQuery.layer,
  PlatformCookieBannerQuery.layer,
  PlatformEmailQuery.layer,
  PluginsListQuery.layer,
  PluginUiQuery.layer
)
