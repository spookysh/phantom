export { KAGE_VERSION, escapeHtml, escapeXml, normalizeSiteUrl, nowIso, slugify } from "./types.ts"
export type {
  KageApiKeyRow,
  KageAuthorApi,
  KageHandlerOptions,
  KageMediaRow,
  KageNewsletterRow,
  KagePorts,
  KagePostHydrated,
  KagePostMetaRow,
  KagePostRow,
  KageProductRow,
  KageRedirectRow,
  KageRoleRow,
  KageSettingRow,
  KageSnippetRow,
  KageTagApi,
  KageTagRow,
  KageThemeRow,
  KageUserRow,
  KageWebhookRow
} from "./types.ts"

export { DEFAULT_ROUTES_YAML, runKageMigrations } from "./db/migrations.ts"

export {
  fromHex,
  hashPassword,
  hmacSha256,
  parseCookies,
  parseGhostJwtUnverified,
  randomHex,
  randomObjectId,
  randomUuid,
  sha256Hex,
  signGhostAdminJwt,
  toHex,
  verifyGhostAdminJwt,
  verifyPassword
} from "./crypto.ts"
export type { GhostJwtHeader, GhostJwtPayload } from "./crypto.ts"

export {
  MAX_NQL_DEPTH,
  MAX_NQL_LENGTH,
  compilePostNqlPredicate,
  compilePostNqlToSql,
  parseNql
} from "./nql/index.ts"
export type { CompiledSqlFilter, NqlAst, NqlPropExpr, NqlScalar } from "./nql/index.ts"

export {
  estimateReadingTime,
  extractExcerpt,
  htmlToLexical,
  htmlToPlaintext,
  isLexicalDocument,
  markdownToLexical,
  renderLexical,
  renderLexicalSync,
  renderMobiledoc,
  renderSimpleMarkdown,
  rewriteLexicalUrls
} from "./lexical/index.ts"
export type { LexicalRenderOptions, LexicalRenderResult } from "./lexical/index.ts"

export {
  STARTER_THEMES,
  getStarterTheme,
  renderThemeTemplate,
  validateTheme
} from "./theme/index.ts"
export type {
  GScanIssue,
  GScanReport,
  StarterThemeBundle,
  ThemePaginationContext,
  ThemeRenderData,
  ThemeSiteContext
} from "./theme/index.ts"

export {
  KageHookRegistry,
  deleteInstalledPlugin,
  getPluginKvText,
  listInstalledPlugins,
  setPluginKvText,
  upsertInstalledPlugin
} from "./extensions/index.ts"
export type {
  KageHeadFootHookContext,
  KageHookMap,
  KageHookName,
  KagePostHtmlHookContext,
  KageWebhookPayloadHookContext
} from "./extensions/index.ts"

export { KageCmsAdapterLive, makeKageCmsAdapter } from "./adapter.ts"
export type { KageCmsAdapterConfig } from "./adapter.ts"

export { createKageHandler } from "./http/handler.ts"
export type { KageHandlerExtendedOptions } from "./http/handler.ts"
export { ADMIN_SESSION_COOKIE } from "./http/admin.ts"
