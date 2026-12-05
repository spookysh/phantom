// Ports, options & core utilities
export {
  FUMI_ENGINE_VERSION,
  type FumiPorts,
  type FumiAdminAsset,
  type FumiHandlerOptions,
  escapeHtml,
  escapeAttr,
  escUrl,
  slugify,
  hashPassword,
  verifyPassword
} from "./ports.ts"

// SQLite Migrations
export { FUMI_MIGRATION_STATEMENTS, runFumiMigrations } from "./db/migrations.ts"

// Gutenberg Block Parser, Markdown Converter & Dynamic core/* SSR
export {
  type ParsedBlock,
  parseBlocks,
  parseBlocksTs,
  serializeBlock,
  serializeBlocks,
  wpautop,
  wpautopTs,
  stripHtmlTags,
  makeExcerpt,
  markdownToGutenbergBlocks,
  type RenderSiteInfo,
  type RenderPostItem,
  type RenderCommentItem,
  type BlockRenderProvider,
  type BlockRenderContext,
  renderBlock,
  renderBlocksMarkup,
  tryLoadFumiWasm,
  getLoadedFumiWasm
} from "./blocks/index.ts"

// FSE Block Themes, Hierarchy & theme.json v2/v3 CSS Compiler
export {
  type ThemeJson,
  type FseThemeBundle,
  type BlockPatternDefinition,
  resolveThemeCssVar,
  deepMergeThemeJson,
  compileThemeJsonCss,
  STARTER_THEMES,
  getStarterTheme,
  type FseRouteKind,
  type FseHierarchyInput,
  type ResolvedFseTemplate,
  getTemplateHierarchyCandidates,
  resolveFseTemplate,
  resolveFseTemplatePart
} from "./theme/index.ts"

// Portable Tools: PHP Serialization-Safe Search/Replace & WXR 1.2
export {
  type PhpValue,
  type PhpKey,
  utf8ByteLength,
  parsePhpSerialized,
  serializePhpNode,
  phpSerialize,
  phpUnserialize,
  isPhpSerialized,
  phpSearchReplaceUrls
} from "./portable/php-serialize.ts"

export {
  type WxrAuthor,
  type WxrTerm,
  type WxrPostMeta,
  type WxrComment,
  type WxrItem,
  type WxrDocument,
  parseWxr,
  exportWxr
} from "./portable/wxr.ts"

// Extensions: Tier-0 / Tier-1 Hooks & WASM Plugin Registry
export {
  type FumiHookName,
  type FumiContentHookContext,
  type FumiHeadFooterOutput,
  type FumiRestActionInput,
  type FumiRestActionResult,
  FumiHookRegistry,
  type InstallWasmPluginInput,
  listWasmPlugins,
  getWasmPlugin,
  installWasmPlugin,
  toggleWasmPlugin,
  deleteWasmPlugin,
  renderPluginUiScreen,
  dispatchPluginUiAction
} from "./extensions/index.ts"

// CmsAdapter + FumiEngineFacet
export {
  type FumiCmsAdapterConfig,
  makeFumiCmsAdapter,
  FumiCmsAdapterLive
} from "./adapter.ts"

// HTTP Handler
export { type FumiHandlerExtra, createFumiHandler } from "./http/handler.ts"
