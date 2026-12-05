import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { FileDrop } from "@effect/ui-kit"
import { Cause, Effect, Layer, Schema } from "effect"
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  Replace,
  Search,
  ShieldCheck,
  Sparkles,
  Upload
} from "lucide"
import {
  SAMPLE_MIGRATION_ACF_JSON,
  SAMPLE_MIGRATION_WXR_XML,
  seoPluginBadgeTone,
  seoPluginLabel
} from "#lib/migration-sample"
import { totalStoreRows } from "#lib/shard-helpers"
import { wpApi } from "#lib/wp-api"
import {
  typedJson,
  type MigrationAnalyzePreview,
  type MigrationExecuteOptions,
  type MigrationExecuteResponse,
  type SearchReplaceResult,
  type ShardsResyncResult
} from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpDescription, WpFieldLabel, WpInput, WpTextarea } from "#ui/input"
import { WpListTable, wpListTableClasses } from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import {
  AcfTag,
  CommentsTag,
  MediaTag,
  PostsTag,
  ShardsQuery,
  ShardsTag,
  StatusTag,
  TermsTag
} from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

const BrowserFileSchema = Schema.declare(
  (u): u is File => typeof File !== "undefined" && u instanceof File
)

// ===========================================================================
// 1. Tools Overview (`/wp-admin/tools.php`)
// ===========================================================================

const ToolsNavModel = Schema.Struct({
  srFrom: Schema.String,
  srTo: Schema.String,
  srRunning: Schema.Boolean,
  srResult: Schema.NullOr(typedJson<SearchReplaceResult>())
})

const ToolsNavMessage = UiSchema.TaggedEnum({
  ClickedRoute: { target: Schema.Literals(["import", "export", "health", "design-system"]) },
  UpdatedSrFrom: { value: Schema.String },
  UpdatedSrTo: { value: Schema.String },
  TriggeredSearchReplace: { dryRun: Schema.Boolean },
  SucceededSearchReplace: { result: typedJson<SearchReplaceResult>() },
  FailedSearchReplace: { message: Schema.String }
})

class RunSearchReplaceCommand extends Command.Service<RunSearchReplaceCommand>()(
  "tools/SearchReplace",
  {
    args: { from: Schema.String, to: Schema.String, dryRun: Schema.Boolean },
    success: ToolsNavMessage,
    mode: "queue",
    invalidates: () => [PostsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ from, to, dryRun }) =>
    wpApi.searchReplace({ from, to, dryRun }).pipe(
      Effect.match({
        onSuccess: (result) => ToolsNavMessage.SucceededSearchReplace({ result }),
        onFailure: (err) => ToolsNavMessage.FailedSearchReplace({ message: err.message })
      })
    )
  )
}

const ToolsAvailablePageBase = Html.component({
  name: "ToolsAvailablePage",
  props: Schema.Struct({}),
  model: ToolsNavModel,
  message: ToolsNavMessage
}).make({
  init: () => ({
    srFrom: "",
    srTo: "",
    srRunning: false,
    srResult: null
  }),
  update: {
    ClickedRoute: ($, { target }) =>
      $.run(
        (target === "import"
          ? AdminNavigation.ToolsImport.push()
          : target === "export"
            ? AdminNavigation.ToolsExport.push()
            : target === "design-system"
              ? AdminNavigation.DesignSystem.push()
              : AdminNavigation.SiteHealth.push()
        ).pipe(Command.asNoop)
      ),
    UpdatedSrFrom: ($, { value }) => $.evolve({ srFrom: value }),
    UpdatedSrTo: ($, { value }) => $.evolve({ srTo: value }),
    TriggeredSearchReplace: ($, { dryRun }) => {
      if ($.model.srRunning) return $.model
      if ($.model.srFrom.length < 2) {
        return $.send(ToastProvider, toastError("Search term must be at least 2 characters."))
      }
      return $.evolve({ srRunning: true, srResult: null }).run(
        RunSearchReplaceCommand.make({
          from: $.model.srFrom,
          to: $.model.srTo,
          dryRun
        })
      )
    },
    SucceededSearchReplace: ($, { result }) =>
      $.evolve({ srRunning: false, srResult: result }).send(
        ToastProvider,
        toastSuccess(
          result.dryRun
            ? `Dry run found ${result.totalReplacements} matching replacement(s).`
            : `Replaced ${result.totalReplacements} occurrence(s) safely.`
        )
      ),
    FailedSearchReplace: ($, { message }) =>
      $.evolve({ srRunning: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) =>
    WpAdminShell(h, {
      key: "shell-tools",
      props: { activeSection: "tools", activePath: "tools:available" },
      slots: {
        main: h.div.class("max-w-[920px] space-y-[16px]").children(
          WpPageHeader(h, { title: "Tools" }),
          h.div.class("grid grid-cols-1 gap-[16px] md:grid-cols-2").children(
            WpPostbox(h, {
              title: "Import WXR",
              class: "mb-0",
              bodyClass: "space-y-[10px] p-[16px]",
              body: [
                h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                  "Import posts, pages, categories, tags, and comments from a WXR (.xml) export."
                ),
                h.a
                  .attrs({ href: AdminRoute.ToolsImport.href() })
                  .on("click", ToolsNavMessage.ClickedRoute({ target: "import" }), {
                    preventDefault: "always"
                  })
                  .class(wpButtonVariants({ variant: "secondary" }))
                  .children("Open Importer")
              ]
            }),
            WpPostbox(h, {
              title: "Export WXR",
              class: "mb-0",
              bodyClass: "space-y-[10px] p-[16px]",
              body: [
                h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                  "Download your entire site content as a standard WXR 1.2 XML export file."
                ),
                h.a
                  .attrs({ href: AdminRoute.ToolsExport.href() })
                  .on("click", ToolsNavMessage.ClickedRoute({ target: "export" }), {
                    preventDefault: "always"
                  })
                  .class(wpButtonVariants({ variant: "secondary" }))
                  .children("Open Exporter")
              ]
            }),
            WpPostbox(h, {
              title: "Site Health",
              class: "mb-0",
              bodyClass: "space-y-[10px] p-[16px]",
              body: [
                h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                  "Inspect storage port topology, WASM runtime status, and storage policy."
                ),
                h.a
                  .attrs({ href: AdminRoute.SiteHealth.href() })
                  .on("click", ToolsNavMessage.ClickedRoute({ target: "health" }), {
                    preventDefault: "always"
                  })
                  .class(wpButtonVariants({ variant: "secondary" }))
                  .children("Check Site Health")
              ]
            }),
            WpPostbox(h, {
              title: "Design System",
              class: "mb-0",
              bodyClass: "space-y-[10px] p-[16px]",
              body: [
                h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                  "Browse interactive Rocket Ghost + WordPress 7.1.5 @effect/ui design system components."
                ),
                h.a
                  .attrs({ href: AdminRoute.DesignSystem.href() })
                  .on("click", ToolsNavMessage.ClickedRoute({ target: "design-system" }), {
                    preventDefault: "always"
                  })
                  .class(wpButtonVariants({ variant: "secondary" }))
                  .children("Open Design System")
              ]
            })
          ),

          // PHP-Serialization-Safe URL Search & Replace
          WpPostbox(h, {
            id: "url-search-replace-section",
            title: "URL Search & Replace (PHP-Serialization-Safe)",
            icon: Replace,
            headerAction: WpBadge(h, { tone: "shard" }).children("PHP-Serialization-Safe"),
            bodyClass: "space-y-[12px] p-[16px]",
            body: [
              h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                "Safely rewrite URLs or strings across wp_posts, wp_posts_ext.fields_json, wp_postmeta, and wp_options without corrupting PHP-serialized byte lengths."
              ),
              WpFormTable(h, {
                rows: [
                  WpFormRow(h, {
                    label: "Search for",
                    htmlFor: "sr-from",
                    control: WpInput(h, {
                      id: "sr-from",
                      type: "text",
                      size: "regular",
                      mono: true,
                      placeholder: "https://old-domain.example",
                      value: model.srFrom,
                      onUpdate: ({ value }) => ToolsNavMessage.UpdatedSrFrom({ value })
                    })
                  }),
                  WpFormRow(h, {
                    label: "Replace with",
                    htmlFor: "sr-to",
                    control: WpInput(h, {
                      id: "sr-to",
                      type: "text",
                      size: "regular",
                      mono: true,
                      placeholder: "https://new-domain.example",
                      value: model.srTo,
                      onUpdate: ({ value }) => ToolsNavMessage.UpdatedSrTo({ value })
                    })
                  })
                ]
              }),
              WpSubmitRow(h, { class: "pt-[8px]" }).children(
                WpButton(h, {
                  id: "sr-dry-run-btn",
                  variant: "secondary",
                  loading: model.srRunning,
                  onPress: ToolsNavMessage.TriggeredSearchReplace({ dryRun: true })
                }).children("Dry Run Preview"),
                WpButton(h, {
                  id: "sr-run-btn",
                  variant: "primary",
                  loading: model.srRunning,
                  onPress: ToolsNavMessage.TriggeredSearchReplace({ dryRun: false })
                }).children("Run Replace")
              ),
              model.srResult &&
                WpNotice(h, {
                  tone: model.srResult.dryRun ? "info" : "success",
                  class: "my-0",
                  children: `${model.srResult.dryRun ? "Dry run preview" : "Completed"}: ${model.srResult.totalReplacements} total replacement(s) — posts: ${model.srResult.updatedPosts}, ACF fields_json: ${model.srResult.updatedFieldsJson}, postmeta: ${model.srResult.updatedPostMeta}, options: ${model.srResult.updatedOptions}.`
                })
            ]
          })
        )
      }
    })
})

export const ToolsAvailablePage = ToolsAvailablePageBase.pipe(
  Component.provide(RunSearchReplaceCommand.layer)
)

// ===========================================================================
// 2. 60-Second WordPress Migration Wizard (`/wp-admin/import.php`)
// ===========================================================================

const ImportModel = Schema.Struct({
  wxrXml: Schema.String,
  wxrFileName: Schema.String,
  acfJson: Schema.String,
  acfFileName: Schema.String,
  showRawEditors: Schema.Boolean,
  analyzing: Schema.Boolean,
  preview: Schema.NullOr(typedJson<MigrationAnalyzePreview>()),
  mapSeoMeta: Schema.Boolean,
  mapAcfFields: Schema.Boolean,
  pullRemoteMedia: Schema.Boolean,
  maxMediaCount: Schema.String,
  rewriteSourceUrls: Schema.Boolean,
  executing: Schema.Boolean,
  executionResult: Schema.NullOr(typedJson<MigrationExecuteResponse>())
})

const ImportMessage = UiSchema.TaggedEnum({
  PickedWxrFiles: { files: Schema.Array(BrowserFileSchema) },
  ReadWxrFile: { name: Schema.String, xml: Schema.String },
  PickedAcfFiles: { files: Schema.Array(BrowserFileSchema) },
  ReadAcfFile: { name: Schema.String, json: Schema.String },
  UpdatedWxrXml: { value: Schema.String },
  UpdatedAcfJson: { value: Schema.String },
  ToggledRawEditors: {},
  LoadedSampleFixture: {},
  ResetWizard: {},
  TriggeredAnalyze: {},
  SucceededAnalyze: { preview: typedJson<MigrationAnalyzePreview>() },
  ToggledMapSeo: { checked: Schema.Boolean },
  ToggledMapAcf: { checked: Schema.Boolean },
  ToggledPullMedia: { checked: Schema.Boolean },
  UpdatedMaxMediaCount: { value: Schema.String },
  ToggledRewriteUrls: { checked: Schema.Boolean },
  TriggeredExecute: {},
  SucceededExecute: { result: typedJson<MigrationExecuteResponse>() },
  ClickedDestination: { target: Schema.Literals(["posts", "acf", "media"]) },
  FailedAction: { message: Schema.String }
})

class ReadWxrFileCommand extends Command.Service<ReadWxrFileCommand>()("tools/ReadWxrFile", {
  args: { file: BrowserFileSchema },
  success: ImportMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(({ file }) =>
    Effect.tryPromise({
      try: () => file.text(),
      catch: () => new Error("Could not read WXR XML file.")
    }).pipe(
      Effect.match({
        onSuccess: (xml) => ImportMessage.ReadWxrFile({ name: file.name, xml }),
        onFailure: (err) => ImportMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class ReadAcfFileCommand extends Command.Service<ReadAcfFileCommand>()("tools/ReadAcfFile", {
  args: { file: BrowserFileSchema },
  success: ImportMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(({ file }) =>
    Effect.tryPromise({
      try: () => file.text(),
      catch: () => new Error("Could not read ACF export JSON file.")
    }).pipe(
      Effect.match({
        onSuccess: (json) => ImportMessage.ReadAcfFile({ name: file.name, json }),
        onFailure: (err) => ImportMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class AnalyzeMigrationCommand extends Command.Service<AnalyzeMigrationCommand>()(
  "tools/AnalyzeMigration",
  {
    args: {
      wxrXml: Schema.String,
      acfJson: Schema.String
    },
    success: ImportMessage,
    mode: "switch"
  }
) {
  static readonly layer = this.toLayer(({ wxrXml, acfJson }) =>
    wpApi.analyzeMigration({ wxrXml, acfJson }).pipe(
      Effect.match({
        onSuccess: (res) => ImportMessage.SucceededAnalyze({ preview: res.preview }),
        onFailure: (err) => ImportMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class ExecuteMigrationCommand extends Command.Service<ExecuteMigrationCommand>()(
  "tools/ExecuteMigration",
  {
    args: {
      wxrXml: Schema.String,
      acfJson: Schema.String,
      options: typedJson<MigrationExecuteOptions>()
    },
    success: ImportMessage,
    mode: "queue",
    invalidates: () => [PostsTag, TermsTag, CommentsTag, MediaTag, AcfTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ wxrXml, acfJson, options }) =>
    wpApi.executeMigration({ wxrXml, acfJson, options }).pipe(
      Effect.match({
        onSuccess: (result) => ImportMessage.SucceededExecute({ result }),
        onFailure: (err) => ImportMessage.FailedAction({ message: err.message })
      })
    )
  )
}

const ToolsImportPageBase = Html.component({
  name: "ToolsImportPage",
  props: Schema.Struct({}),
  model: ImportModel,
  message: ImportMessage
}).make({
  init: () => ({
    wxrXml: "",
    wxrFileName: "",
    acfJson: "",
    acfFileName: "",
    showRawEditors: false,
    analyzing: false,
    preview: null,
    mapSeoMeta: true,
    mapAcfFields: true,
    pullRemoteMedia: false,
    maxMediaCount: "25",
    rewriteSourceUrls: true,
    executing: false,
    executionResult: null
  }),
  update: {
    PickedWxrFiles: ($, { files }) => {
      const f = files[0]
      if (!f) return $.model
      return $.run(ReadWxrFileCommand.make({ file: f }))
    },
    ReadWxrFile: ($, { name, xml }) =>
      $.evolve({
        wxrFileName: name,
        wxrXml: xml,
        preview: null,
        executionResult: null
      }),
    PickedAcfFiles: ($, { files }) => {
      const f = files[0]
      if (!f) return $.model
      return $.run(ReadAcfFileCommand.make({ file: f }))
    },
    ReadAcfFile: ($, { name, json }) =>
      $.evolve({
        acfFileName: name,
        acfJson: json,
        preview: null,
        executionResult: null
      }),
    UpdatedWxrXml: ($, { value }) =>
      $.evolve({ wxrXml: value, preview: null, executionResult: null }),
    UpdatedAcfJson: ($, { value }) =>
      $.evolve({ acfJson: value, preview: null, executionResult: null }),
    ToggledRawEditors: ($) => $.evolve({ showRawEditors: (v) => !v }),
    LoadedSampleFixture: ($) =>
      $.evolve({
        wxrFileName: "sample-yoast-acf-export.xml",
        wxrXml: SAMPLE_MIGRATION_WXR_XML,
        acfFileName: "sample-acf-export.json",
        acfJson: SAMPLE_MIGRATION_ACF_JSON,
        preview: null,
        executionResult: null
      }).send(
        ToastProvider,
        toastSuccess("Loaded Sample Yoast SEO + ACF Repeater WXR fixture. Ready to analyze!")
      ),
    ResetWizard: ($) =>
      $.evolve({
        wxrXml: "",
        wxrFileName: "",
        acfJson: "",
        acfFileName: "",
        analyzing: false,
        preview: null,
        executing: false,
        executionResult: null
      }),
    TriggeredAnalyze: ($) => {
      if ((!$.model.wxrXml.trim() && !$.model.acfJson.trim()) || $.model.analyzing) {
        return $.send(
          ToastProvider,
          toastError("Drop a WXR .xml or acf-export.json file (or load the sample fixture) first.")
        )
      }
      return $.evolve({ analyzing: true, preview: null, executionResult: null }).run(
        AnalyzeMigrationCommand.make({
          wxrXml: $.model.wxrXml,
          acfJson: $.model.acfJson
        })
      )
    },
    SucceededAnalyze: ($, { preview }) =>
      $.evolve({ analyzing: false, preview }).send(
        ToastProvider,
        toastSuccess(
          `Dry-run analysis complete: ${preview.counts.posts} post(s), ${preview.counts.pages} page(s), ${preview.counts.customPostTypes} CPT item(s), ${preview.acfFieldGroupsCount} ACF group(s).`
        )
      ),
    ToggledMapSeo: ($, { checked }) => $.evolve({ mapSeoMeta: checked }),
    ToggledMapAcf: ($, { checked }) => $.evolve({ mapAcfFields: checked }),
    ToggledPullMedia: ($, { checked }) => $.evolve({ pullRemoteMedia: checked }),
    UpdatedMaxMediaCount: ($, { value }) => $.evolve({ maxMediaCount: value }),
    ToggledRewriteUrls: ($, { checked }) => $.evolve({ rewriteSourceUrls: checked }),
    TriggeredExecute: ($) => {
      if ((!$.model.wxrXml.trim() && !$.model.acfJson.trim()) || $.model.executing) {
        return $.send(
          ToastProvider,
          toastError("Load a WXR .xml or acf-export.json export before running migration.")
        )
      }
      const parsedCap = Number.parseInt($.model.maxMediaCount, 10)
      const maxMediaCount = Number.isFinite(parsedCap) ? Math.max(1, Math.min(50, parsedCap)) : 25
      return $.evolve({ executing: true, executionResult: null }).run(
        ExecuteMigrationCommand.make({
          wxrXml: $.model.wxrXml,
          acfJson: $.model.acfJson,
          options: {
            mapSeoMeta: $.model.mapSeoMeta,
            mapAcfFields: $.model.mapAcfFields,
            pullRemoteMedia: $.model.pullRemoteMedia,
            maxMediaCount,
            rewriteSourceUrls: $.model.rewriteSourceUrls
          }
        })
      )
    },
    SucceededExecute: ($, { result }) =>
      $.evolve({ executing: false, executionResult: result })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(
          ToastProvider,
          toastSuccess(
            `Migration complete! Imported ${result.imported.posts} post(s), ${result.imported.pages} page(s), ${result.imported.customPosts} CPT item(s), and ${result.imported.acfFieldGroups} ACF group(s).`
          )
        ),
    ClickedDestination: ($, { target }) => {
      const cmd =
        target === "posts"
          ? AdminNavigation.EditList.push({ search: {} })
          : target === "acf"
            ? AdminNavigation.AcfStudio.push({ search: {} })
            : AdminNavigation.MediaLibrary.push({ search: {} })
      return $.run(cmd.pipe(Command.asNoop))
    },
    FailedAction: ($, { message }) =>
      $.evolve({ analyzing: false, executing: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const hasInput = model.wxrXml.trim().length > 0 || model.acfJson.trim().length > 0
    const preview = model.preview
    const execResult = model.executionResult
    const activeStep = execResult !== null ? 3 : preview !== null ? 2 : 1

    const stepBadge = (stepNum: number, label: string) => {
      const done = activeStep > stepNum || (stepNum === 3 && execResult !== null)
      const current = activeStep === stepNum && !done
      return h.div
        .key(`step-${stepNum}`)
        .class(
          "flex items-center gap-[6px] rounded-[2px] border px-[10px] py-[5px] text-[12px] " +
            (done
              ? "border-[#b8e6bf] bg-[#edfaef] font-semibold text-[#005c12]"
              : current
                ? "border-[#2271b1] bg-[#f0f6fc] font-semibold text-[#135e96]"
                : "border-[#dcdcde] bg-white text-[#646970]")
        )
        .children(
          done
            ? Icon(h, CheckCircle2, { class: "h-3.5 w-3.5 text-[#00a32a]" })
            : h.span
                .class(
                  "inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-[11px] font-semibold " +
                    (current ? "bg-[#2271b1] text-white" : "bg-[#dcdcde] text-[#50575e]")
                )
                .children(String(stepNum)),
          h.span(label)
        )
    }

    return WpAdminShell(h, {
      key: "shell-import",
      props: { activeSection: "tools", activePath: "tools:import" },
      slots: {
        main: h.div.class("max-w-[980px] space-y-[16px]").children(
          WpPageHeader(h, {
            title: "60-Second WordPress Migration",
            action: {
              label: "Load Sample Yoast + ACF Fixture",
              id: "migrate-load-sample-btn",
              icon: Sparkles,
              onClick: ImportMessage.LoadedSampleFixture()
            },
            trailing: WpBadge(h, { tone: "shard" }).children("WXR 1.2 · Zero-EAV ACF · SSRF-Safe Media")
          }),

          // 3-Step Progress Header
          h.div.class("flex flex-wrap items-center gap-[8px]").children(
            stepBadge(1, "Drop Export Files"),
            Icon(h, ArrowRight, { class: "h-3.5 w-3.5 text-[#a7aaad]" }),
            stepBadge(2, "Zero-Write Preview"),
            Icon(h, ArrowRight, { class: "h-3.5 w-3.5 text-[#a7aaad]" }),
            stepBadge(3, "Configure & Run Import")
          ),

          // =================================================================
          // Step 1: Drop WXR (.xml) & Optional ACF (acf-export.json) Files
          // =================================================================
          WpPostbox(h, {
            id: "migration-step-1",
            title: "Step 1 — Select WordPress WXR (.xml) & ACF (acf-export.json)",
            icon: Upload,
            headerAction: hasInput
              ? WpButton(h, {
                  variant: "link",
                  onPress: ImportMessage.ResetWizard()
                }).children("Reset")
              : undefined,
            bodyClass: "space-y-[14px] p-[16px]",
            body: [
              h.p.class("m-0 text-[13px] leading-[1.5] text-[#50575e]").children(
                "Drop a standard WordPress Tools → Export (.xml) file and an optional Advanced Custom Fields JSON export (acf-export.json). Analysis is 100% read-only until you run Step 3."
              ),

              h.div.class("grid grid-cols-1 gap-[14px] md:grid-cols-2").children(
                // Dropzone A: WXR 1.2 XML
                FileDrop(h, {
                  key: "wxr-file-drop",
                  props: { multiple: false, accept: [".xml", "application/xml", "text/xml"] },
                  onEmit: {
                    Picked: ({ files }) => ImportMessage.PickedWxrFiles({ files: [...files] }),
                    Rejected: () =>
                      ImportMessage.FailedAction({
                        message: "Please select a WordPress WXR .xml file."
                      })
                  },
                  view: (fd) =>
                    fd
                      .root(
                        h.div.class(
                          "flex flex-col items-center justify-center rounded-[3px] border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] p-[20px] text-center transition-colors hover:border-[#2271b1]"
                        )
                      )
                      .children(
                        Icon(h, FileText, { class: "mb-[6px] h-6 w-6 text-[#2271b1]" }),
                        h.div
                          .class("text-[13.5px] font-semibold text-[#1d2327]")
                          .children("WordPress WXR Export (.xml)"),
                        h.p
                          .class("mt-[4px] mb-[10px] text-[12px] text-[#646970]")
                          .children(
                            model.wxrFileName
                              ? `Loaded: ${model.wxrFileName} (${Math.max(1, Math.round(model.wxrXml.length / 1024))} KB)`
                              : "Posts, pages, CPTs, comments, Yoast/RankMath/AIOSEO & ACF postmeta"
                          ),
                        fd
                          .trigger(
                            h.button
                              .attrs({ type: "button", id: "migrate-wxr-select-btn" })
                              .class(wpButtonVariants({ variant: "secondary", size: "sm" }))
                          )
                          .children(model.wxrXml ? "Replace WXR .xml" : "Choose WXR .xml")
                      )
                }),

                // Dropzone B: Optional ACF Export JSON
                FileDrop(h, {
                  key: "acf-file-drop",
                  props: { multiple: false, accept: [".json", "application/json"] },
                  onEmit: {
                    Picked: ({ files }) => ImportMessage.PickedAcfFiles({ files: [...files] }),
                    Rejected: () =>
                      ImportMessage.FailedAction({
                        message: "Please select an acf-export.json file."
                      })
                  },
                  view: (fd) =>
                    fd
                      .root(
                        h.div.class(
                          "flex flex-col items-center justify-center rounded-[3px] border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] p-[20px] text-center transition-colors hover:border-[#2271b1]"
                        )
                      )
                      .children(
                        Icon(h, FileCode2, { class: "mb-[6px] h-6 w-6 text-[#2271b1]" }),
                        h.div
                          .class("text-[13.5px] font-semibold text-[#1d2327]")
                          .children("ACF Field Groups Export (.json, optional)"),
                        h.p
                          .class("mt-[4px] mb-[10px] text-[12px] text-[#646970]")
                          .children(
                            model.acfFileName
                              ? `Loaded: ${model.acfFileName} (${Math.max(1, Math.round(model.acfJson.length / 1024))} KB)`
                              : "Auto-converts ACF field groups, repeaters & referenced Custom Post Types"
                          ),
                        fd
                          .trigger(
                            h.button
                              .attrs({ type: "button", id: "migrate-acf-select-btn" })
                              .class(wpButtonVariants({ variant: "secondary", size: "sm" }))
                          )
                          .children(model.acfJson ? "Replace acf-export.json" : "Choose acf-export.json")
                      )
                })
              ),

              // Toggleable Raw XML / JSON Paste Editors
              h.div.children(
                WpButton(h, {
                  variant: "link",
                  onPress: ImportMessage.ToggledRawEditors()
                }).children(
                  model.showRawEditors
                    ? "Hide raw WXR XML & ACF JSON editors"
                    : "Or paste / inspect raw WXR XML & ACF JSON directly"
                ),
                model.showRawEditors &&
                  h.div.class("mt-[10px] grid grid-cols-1 gap-[12px] md:grid-cols-2").children(
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Raw WXR 1.2 XML"),
                      WpTextarea(h, {
                        id: "migrate-raw-wxr",
                        rows: 7,
                        mono: true,
                        placeholder: '<?xml version="1.0" encoding="UTF-8"?>...',
                        value: model.wxrXml,
                        onInput: ({ value }) => ImportMessage.UpdatedWxrXml({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Raw ACF Export JSON"),
                      WpTextarea(h, {
                        id: "migrate-raw-acf",
                        rows: 7,
                        mono: true,
                        placeholder: '[{ "key": "group_...", "title": "...", "fields": [...] }]',
                        value: model.acfJson,
                        onInput: ({ value }) => ImportMessage.UpdatedAcfJson({ value })
                      })
                    )
                  )
              ),

              h.div.class("flex flex-wrap items-center gap-[10px] pt-[4px]").children(
                WpButton(h, {
                  id: "migrate-analyze-btn",
                  variant: "primary",
                  loading: model.analyzing,
                  disabled: !hasInput || model.analyzing || model.executing,
                  onPress: ImportMessage.TriggeredAnalyze()
                }).children(
                  Icon(h, Search, { class: "h-4 w-4" }),
                  h.span(model.analyzing ? "Analyzing Export…" : "Analyze Export (Zero-Write Preview)")
                ),
                WpButton(h, {
                  id: "migrate-load-sample-inline-btn",
                  variant: "secondary",
                  disabled: model.analyzing || model.executing,
                  onPress: ImportMessage.LoadedSampleFixture()
                }).children(
                  Icon(h, Sparkles, { class: "h-3.5 w-3.5" }),
                  h.span("Load Sample Yoast + ACF Migration Fixture")
                )
              )
            ]
          }),

          // =================================================================
          // Step 2: Instant Zero-Write Preview
          // =================================================================
          preview !== null &&
            WpPostbox(h, {
              id: "migration-step-2",
              title: "Step 2 — Instant Zero-Write Preview",
              icon: Search,
              headerAction: WpBadge(h, { tone: "info" }).children("Dry Run · 0 Writes"),
              bodyClass: "space-y-[14px] p-[16px]",
              body: [
                // Source Site + Detected SEO + ACF Badges
                h.div
                  .attr("data-migration-preview", "true")
                  .class(
                    "flex flex-wrap items-center justify-between gap-[10px] rounded-[3px] border border-[#dcdcde] bg-[#f6f7f7] px-[12px] py-[10px]"
                  )
                  .children(
                    h.div.children(
                      h.div
                        .class("text-[14px] font-semibold text-[#1d2327]")
                        .children(preview.siteTitle || "WordPress Export"),
                      preview.sourceUrl &&
                        h.div
                          .class("font-[var(--font-editor-mono)] text-[11px] text-[#646970]")
                          .children(preview.sourceUrl)
                    ),
                    h.div.class("flex flex-wrap items-center gap-[6px]").children(
                      WpBadge(h, { tone: seoPluginBadgeTone(preview.detectedSeoPlugin) })
                        .attr("data-detected-seo-plugin", preview.detectedSeoPlugin)
                        .children(
                          `SEO: ${seoPluginLabel(preview.detectedSeoPlugin)} (${preview.seoMappedPosts} mapped)`
                        ),
                      WpBadge(h, {
                        tone: preview.acfFieldGroupsCount > 0 || preview.acfMappedPosts > 0 ? "info" : "default"
                      })
                        .attr("data-detected-acf-groups", String(preview.acfFieldGroupsCount))
                        .children(
                          `ACF: ${preview.acfFieldGroupsCount} group(s) · ${preview.acfMappedPosts} post(s)`
                        ),
                      ...preview.customPostTypesDetected.map((cpt) =>
                        WpBadge(h, { tone: "shard", mono: true })
                          .key(`cpt-${cpt}`)
                          .children(`CPT: ${cpt}`)
                      )
                    )
                  ),

                // Metric Stat Cards
                h.div.class("grid grid-cols-2 gap-[10px] sm:grid-cols-3 lg:grid-cols-6").children(
                  ...[
                    { key: "posts", label: "Posts", value: preview.counts.posts },
                    { key: "pages", label: "Pages", value: preview.counts.pages },
                    { key: "cpts", label: "Custom Types", value: preview.counts.customPostTypes },
                    { key: "comments", label: "Comments", value: preview.counts.comments },
                    {
                      key: "terms",
                      label: "Terms",
                      value: preview.counts.categories + preview.counts.tags
                    },
                    {
                      key: "media",
                      label: "Remote Media",
                      value: preview.remoteMediaUrls.length
                    }
                  ].map((stat) =>
                    h.div
                      .key(stat.key)
                      .attr("data-preview-stat", stat.key)
                      .class(
                        "rounded-[2px] border border-[#c3c4c7] bg-white px-[12px] py-[10px]"
                      )
                      .children(
                        h.div
                          .class("text-[11px] font-medium text-[#646970]")
                          .children(stat.label),
                        h.div
                          .class("mt-[4px] text-[20px] font-semibold leading-none text-[#1d2327]")
                          .children(String(stat.value))
                      )
                  )
                ),

                // Sample Titles Table
                preview.sampleTitles.length > 0 &&
                  h.div.children(
                    h.div
                      .class("mb-[6px] text-[12px] font-semibold text-[#1d2327]")
                      .children(`Sample Content Detected (${preview.sampleTitles.length})`),
                    WpListTable(h, {
                      columns: [{ key: "title", label: "Title" }],
                      showFooter: false,
                      rows: preview.sampleTitles.slice(0, 8).map((title, idx) =>
                        h.tr.key(`sample-${idx}`).class(wpListTableClasses.tr).children(
                          h.td.class(wpListTableClasses.td).children(title)
                        )
                      )
                    })
                  ),

                // Preview Warnings
                preview.warnings.length > 0 &&
                  WpNotice(h, {
                    tone: "warning",
                    class: "my-0",
                    children: h.ul.class("m-0 list-disc pl-[18px]").children(
                      preview.warnings.map((w, idx) => h.li.key(`warn-${idx}`).children(w))
                    )
                  })
              ]
            }),

          // =================================================================
          // Step 3: Configure Options & Run 60-Second Migration
          // =================================================================
          preview !== null &&
            WpPostbox(h, {
              id: "migration-step-3",
              title: "Step 3 — Configure & Run 60-Second Migration",
              icon: ShieldCheck,
              bodyClass: "px-[16px] pb-[16px] pt-[8px]",
              body: h.form
                .on("submit", ImportMessage.TriggeredExecute(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        key: "opt-seo",
                        label: "SEO Metadata",
                        control: WpCheckbox(h, {
                          id: "migrate-opt-seo",
                          checked: model.mapSeoMeta,
                          label:
                            "Map Yoast / Rank Math / AIOSEO fields into Spooky native SEO (`_spooky_seo_*`)",
                          onChange: ({ checked }) => ImportMessage.ToggledMapSeo({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        key: "opt-acf",
                        label: "ACF Field Groups & Meta",
                        control: WpCheckbox(h, {
                          id: "migrate-opt-acf",
                          checked: model.mapAcfFields,
                          label:
                            "Import ACF Field Groups, register CPTs, & consolidate scalar/repeater meta into `wp_posts_ext.fields_json`",
                          onChange: ({ checked }) => ImportMessage.ToggledMapAcf({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        key: "opt-media",
                        label: "Remote Media Import",
                        description:
                          "SSRF-protected download: blocks private/loopback/link-local IPs, enforces 10 MiB file cap & image MIME allowlist, and rewrites URLs to `/wp-content/uploads/migrated/...`.",
                        control: h.div.class("space-y-[8px]").children(
                          WpCheckbox(h, {
                            id: "migrate-opt-media",
                            checked: model.pullRemoteMedia,
                            label: "Pull remote media into Media Storage & rewrite post image URLs",
                            onChange: ({ checked }) => ImportMessage.ToggledPullMedia({ checked })
                          }),
                          model.pullRemoteMedia &&
                            h.div.class("flex items-center gap-[8px] pl-[24px]").children(
                              h.span
                                .class("text-[12px] text-[#50575e]")
                                .children("Max files per run (1–50):"),
                              WpInput(h, {
                                id: "migrate-max-media",
                                type: "number",
                                size: "small",
                                min: "1",
                                max: "50",
                                value: model.maxMediaCount,
                                onUpdate: ({ value }) =>
                                  ImportMessage.UpdatedMaxMediaCount({ value })
                              })
                            )
                        )
                      }),
                      WpFormRow(h, {
                        key: "opt-rewrite",
                        label: "Rewrite Source URLs",
                        control: WpCheckbox(h, {
                          id: "migrate-opt-rewrite",
                          checked: model.rewriteSourceUrls,
                          label: "Rewrite legacy source domain links inside imported post content",
                          onChange: ({ checked }) => ImportMessage.ToggledRewriteUrls({ checked })
                        })
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "migrate-execute-btn",
                      type: "submit",
                      variant: "primary",
                      size: "lg",
                      loading: model.executing,
                      disabled: model.executing || model.analyzing
                    }).children(
                      Icon(h, Upload, { class: "h-4 w-4" }),
                      h.span(model.executing ? "Running Migration…" : "Run 60-Second Migration")
                    )
                  )
                )
            }),

          // =================================================================
          // Completion Summary
          // =================================================================
          execResult !== null &&
            WpPostbox(h, {
              id: "migration-complete",
              title: "Migration Complete",
              icon: CheckCircle2,
              iconClass: "text-[#00a32a]",
              headerAction: WpBadge(h, { tone: "success" }).children("Shards Synced & Cache Purged"),
              bodyClass: "space-y-[14px] p-[16px]",
              body: [
                WpNotice(h, {
                  tone: "success",
                  class: "my-0",
                  children: h.div.attr("data-migration-complete", "true").children(
                    h.strong("60-Second Migration succeeded! "),
                    `Imported ${execResult.imported.posts} post(s), ${execResult.imported.pages} page(s), ${execResult.imported.customPosts} custom post(s), ${execResult.imported.comments} comment(s), ${execResult.imported.seoMappedPosts} SEO-mapped item(s), and ${execResult.imported.acfFieldGroups} ACF field group(s).`
                  )
                }),

                WpListTable(h, {
                  columns: [
                    { key: "metric", label: "Migrated Resource" },
                    { key: "count", label: "Count", widthClass: "w-[120px]" }
                  ],
                  showFooter: false,
                  rows: [
                    { k: "Posts", v: execResult.imported.posts },
                    { k: "Pages", v: execResult.imported.pages },
                    { k: "Custom Post Type Items", v: execResult.imported.customPosts },
                    { k: "Categories & Tags", v: execResult.imported.categories + execResult.imported.tags },
                    { k: "Sharded Comments", v: execResult.imported.comments },
                    { k: "SEO-Mapped Posts (`_spooky_seo_*`)", v: execResult.imported.seoMappedPosts },
                    { k: "ACF Field Groups Registered", v: execResult.imported.acfFieldGroups },
                    { k: "ACF-Mapped Posts (`fields_json`)", v: execResult.imported.acfMappedPosts },
                    {
                      k: "Media Pulled / Skipped",
                      v: `${execResult.imported.mediaPulled} / ${execResult.imported.mediaSkipped}`
                    },
                    { k: "Source URLs Rewritten", v: execResult.imported.urlsRewritten }
                  ].map((item) =>
                    h.tr.key(item.k).class(wpListTableClasses.tr).children(
                      h.td.class(wpListTableClasses.td).children(item.k),
                      h.td
                        .class(wpListTableClasses.td + " font-semibold text-[#1d2327]")
                        .children(String(item.v))
                    )
                  )
                }),

                execResult.warnings.length > 0 &&
                  WpNotice(h, {
                    tone: "warning",
                    class: "my-0",
                    children: h.ul.class("m-0 list-disc pl-[18px]").children(
                      execResult.warnings.map((w, idx) => h.li.key(`exec-warn-${idx}`).children(w))
                    )
                  }),

                h.div.class("flex flex-wrap items-center gap-[8px] pt-[4px]").children(
                  WpButton(h, {
                    variant: "primary",
                    onPress: ImportMessage.ClickedDestination({ target: "posts" })
                  }).children(
                    Icon(h, FileText, { class: "h-4 w-4" }),
                    h.span("View All Posts")
                  ),
                  WpButton(h, {
                    variant: "secondary",
                    onPress: ImportMessage.ClickedDestination({ target: "acf" })
                  }).children(
                    Icon(h, Database, { class: "h-4 w-4" }),
                    h.span("Inspect ACF Studio")
                  ),
                  WpButton(h, {
                    variant: "secondary",
                    onPress: ImportMessage.ClickedDestination({ target: "media" })
                  }).children(
                    Icon(h, ImageIcon, { class: "h-4 w-4" }),
                    h.span("Open Media Library")
                  )
                )
              ]
            }),

          // Subtle hint when empty
          !hasInput &&
            WpDescription(h).children(
              "Tip: Click “Load Sample Yoast + ACF Fixture” above to test the complete dry-run preview, SEO auto-mapping, and ACF repeater import in seconds."
            )
        )
      }
    })
  }
})

export const ToolsImportPage = ToolsImportPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      ReadWxrFileCommand.layer,
      ReadAcfFileCommand.layer,
      AnalyzeMigrationCommand.layer,
      ExecuteMigrationCommand.layer
    )
  )
)

// ===========================================================================
// 3. WXR Export (`/wp-admin/export.php`)
// ===========================================================================

export const ToolsExportPage = Html.component({
  name: "ToolsExportPage",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    WpAdminShell(h, {
      key: "shell-export",
      props: { activeSection: "tools", activePath: "tools:export" },
      slots: {
        main: h.div.class("max-w-[760px] space-y-[16px]").children(
          WpPageHeader(h, { title: "Export" }),
          WpPostbox(h, {
            title: "Choose what to export",
            bodyClass: "space-y-[16px] p-[20px]",
            body: [
              h.p.class("m-0 text-[13.5px] leading-[1.5] text-[#50575e]").children(
                "Click the button below to download a standard WXR 1.2 XML export file containing your posts, pages, comments, categories, and tags."
              ),
              h.a
                .attrs({ href: "/wp-json/wp-cf/v1/wxr/export", download: "spooky-export.xml" })
                .class(wpButtonVariants({ variant: "primary" }))
                .children(Icon(h, Download, { class: "h-4 w-4" }), h.span("Download Export File"))
            ]
          })
        )
      }
    })
})

// ===========================================================================
// 4. Site Health & Storage Port Topology (`/wp-admin/site-health.php`)
// ===========================================================================

const SiteHealthModel = Schema.Struct({
  resyncing: Schema.Boolean,
  lastResync: Schema.NullOr(typedJson<ShardsResyncResult>())
})

const SiteHealthMessage = UiSchema.TaggedEnum({
  ClickedResyncShards: {},
  SucceededResync: { result: typedJson<ShardsResyncResult>() },
  FailedResync: { message: Schema.String }
})

class ResyncShardsCommand extends Command.Service<ResyncShardsCommand>()(
  "siteHealth/ResyncShards",
  {
    success: SiteHealthMessage,
    mode: "queue",
    invalidates: () => [ShardsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(() =>
    wpApi.resyncShards().pipe(
      Effect.match({
        onSuccess: (result) => SiteHealthMessage.SucceededResync({ result }),
        onFailure: (err) => SiteHealthMessage.FailedResync({ message: err.message })
      })
    )
  )
}

function formatRowSummary(rows: Record<string, number> | undefined): string {
  if (!rows) return "0 rows"
  const entries = Object.entries(rows).filter(([, n]) => typeof n === "number")
  if (entries.length === 0) return "0 rows"
  return entries
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ")
}

const SiteHealthPageBase = Html.component({
  name: "SiteHealthPage",
  props: Schema.Struct({}),
  model: SiteHealthModel,
  message: SiteHealthMessage,
  reads: { session: SessionProvider },
  queries: {
    shards: {
      query: ShardsQuery,
      args: () => ({})
    }
  }
}).make({
  init: () => ({
    resyncing: false,
    lastResync: null
  }),
  update: {
    ClickedResyncShards: ($) => {
      if ($.model.resyncing) return $.model
      return $.evolve({ resyncing: true }).run(ResyncShardsCommand.make())
    },
    SucceededResync: ($, { result }) =>
      $.evolve({ resyncing: false, lastResync: result })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(
          ToastProvider,
          toastSuccess(
            `Shards resynced: ${result.indexedPosts} posts, ${result.indexedTerms} terms, ${result.syncedPostCommentShards} comment shards.`
          )
        ),
    FailedResync: ($, { message }) =>
      $.evolve({ resyncing: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const status = h.reads.session.status
    const shardsData = h.queries.shards._tag === "Success" ? h.queries.shards.value : null

    const checks = [
      { label: "Compatibility Contract", value: "Compatible with WordPress® 7.1.5 Block Themes & REST API" },
      { label: "Storage Architecture", value: "Host-Agnostic Port-Backed Storage (Content, Search, Comments, Subscribers, Extensions)" },
      { label: "Active Block Theme", value: status?.activeTheme || "twentytwentyfive" },
      { label: "REST API & Nonce Auth", value: status?.restNonce ? "Healthy (Authenticated)" : "Active" },
      {
        label: "Content Inventory",
        value: status
          ? `${status.counts.posts} posts, ${status.counts.pages} pages, ${status.counts.media} media, ${status.counts.comments} comments, ${status.counts.users} users`
          : "Loading…"
      }
    ]

    const shardCards = shardsData
      ? [
          {
            key: "content-store",
            title: "Content Store",
            role: "Editorial Core & Media Metadata",
            naming: "port:content:${siteId}",
            healthy: shardsData.coordinator.healthy,
            tables: shardsData.coordinator.tables,
            totalRows: totalStoreRows(shardsData.coordinator.rows),
            detail: formatRowSummary(shardsData.coordinator.rows)
          },
          {
            key: "search-port",
            title: "Search Port",
            role: "Full-Text Search Index (EN + CJK)",
            naming: "port:search:${siteId}",
            healthy: shardsData.search.healthy,
            tables: shardsData.search.tables,
            totalRows: totalStoreRows(shardsData.search.rows),
            detail: formatRowSummary(shardsData.search.rows)
          },
          {
            key: "comments-port",
            title: "Comments Port",
            role: "Per-Post Comment Storage",
            naming: "port:comments:${siteId}:${postId}",
            healthy: shardsData.commentsIndex.healthy,
            tables: 2,
            totalRows: shardsData.commentsIndex.totalComments,
            detail: `${shardsData.commentsIndex.activePostShards} active comment partition(s) · ${shardsData.commentsIndex.totalComments} total comments`
          },
          {
            key: "comments-index",
            title: "Comments Index",
            role: "Global Comments Feed & Moderation Index",
            naming: "port:comments-index:${siteId}",
            healthy: shardsData.commentsIndex.healthy,
            tables: shardsData.commentsIndex.tables,
            totalRows: totalStoreRows(shardsData.commentsIndex.rows),
            detail: `total: ${shardsData.commentsIndex.totalComments} · pending: ${shardsData.commentsIndex.pendingComments}`
          },
          {
            key: "subscribers-port",
            title: "Subscribers Port",
            role: "Partitioned Subscriber Directory",
            naming: "port:subscribers:${siteId}",
            healthy: shardsData.subscribers.healthy,
            tables: shardsData.subscribers.tables,
            totalRows: totalStoreRows(shardsData.subscribers.rows),
            detail: `${shardsData.subscribers.subscriberCount} subscriber(s)`
          },
          {
            key: "extension-storage",
            title: "Extension Storage",
            role: "Isolated Plugin KV, Records & Schedules",
            naming: "port:extensions:${siteId}:${slug}",
            healthy: shardsData.sampleExtension.healthy,
            tables: shardsData.sampleExtension.tables,
            totalRows: totalStoreRows(shardsData.sampleExtension.rows),
            detail: formatRowSummary(shardsData.sampleExtension.rows)
          }
        ]
      : []

    const allShardsHealthy =
      shardCards.length === 6 && shardCards.every((card) => card.healthy)

    return WpAdminShell(h, {
      key: "shell-health",
      props: { activeSection: "tools", activePath: "tools:health" },
      slots: {
        main: h.div.class("max-w-[1140px] space-y-[20px]").children(
          WpPageHeader(h, {
            title: "Site Health",
            trailing: WpButton(h, {
              id: "resync-shards-btn",
              variant: "primary",
              loading: model.resyncing,
              onPress: SiteHealthMessage.ClickedResyncShards()
            }).children(
              !model.resyncing && Icon(h, RefreshCw, { class: "h-3.5 w-3.5" }),
              h.span(
                model.resyncing
                  ? "Resyncing Shards…"
                  : "Resync Search & Comment Shards"
              )
            )
          }),

          // Overall Health Banner
          WpPostbox(h, {
            title: allShardsHealthy ? "Good — All 6 Storage Ports Healthy" : "Good",
            icon: ShieldCheck,
            iconClass: "text-[#00a32a]",
            bodyClass: "space-y-[16px] p-[20px]",
            body: [
              h.div.class("flex items-center gap-[12px] border-b border-[#dcdcde] pb-[14px]").children(
                h.div
                  .class(
                    "flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#edfaef] text-[#00a32a]"
                  )
                  .children(Icon(h, ShieldCheck, { class: "h-6 w-6" })),
                h.div.class("flex-1").children(
                  h.div.class("text-[15px] font-semibold text-[#1d2327]").children(
                    allShardsHealthy ? "All 6 Storage Ports Online" : "Site Health Summary"
                  ),
                  h.p.class("m-0 text-[13px] text-[#50575e]").children(
                    "Fumi CMS port-backed architecture is online with isolated search, comments, and extension storage."
                  )
                )
              ),
              h.div
                .class("grid grid-cols-1 gap-x-[32px] divide-y divide-[#f0f0f1] md:grid-cols-2 md:divide-y-0")
                .children(
                  checks.map((c) =>
                    h.div
                      .key(c.label)
                      .class(
                        "flex items-center justify-between gap-[12px] border-b border-[#f0f0f1] py-[8px] text-[13px]"
                      )
                      .children(
                        h.div
                          .class("inline-flex items-center gap-[8px] font-medium text-[#1d2327]")
                          .children(Icon(h, CheckCircle2, { class: "h-4 w-4 text-[#00a32a]" }), h.span(c.label)),
                        h.span.class("text-right text-[#50575e]").children(c.value)
                      )
                  )
                )
            ]
          }),

          // Storage Port Topology Section
          WpPostbox(h, {
            id: "shard-topology-section",
            title: "Storage Port Topology",
            icon: Database,
            headerAction:
              shardsData &&
              h.div.class("hidden flex-wrap items-center gap-2 sm:flex").children(
                WpBadge(h, { tone: "shard" }).children("Fumi Storage Ports"),
                WpBadge(h, { tone: "default", mono: true }).children("6 Logical Ports")
              ),
            bodyClass: "space-y-[16px] p-[20px]",
            body: [
              model.lastResync &&
                WpNotice(h, {
                  tone: "success",
                  class: "my-0",
                  children: `Last resync completed: ${model.lastResync.indexedPosts} posts indexed, ${model.lastResync.indexedTerms} terms indexed, ${model.lastResync.syncedPostCommentShards} comment partition(s) synced.`
                }),

              h.queries.shards._tag === "Initial"
                ? h.div.class("py-10 text-center text-[#646970]").children(
                    "Inspecting storage ports…"
                  )
                : h.queries.shards._tag === "Failure"
                  ? WpNotice(h, {
                      tone: "error",
                      class: "my-0",
                      children: `Unable to load shard topology: ${(Cause.squash(h.queries.shards.cause) as { message?: string } | undefined)?.message || "Request failed"}`
                    })
                  : h.div.class("grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3").children(
                      shardCards.map((card) =>
                        h.article
                          .key(card.key)
                          .attr("data-shard-card", card.key)
                          .class(
                            "flex flex-col justify-between rounded-[3px] border border-[#c3c4c7] bg-[#fafafa] p-4"
                          )
                          .children(
                            h.div.class("space-y-2").children(
                              h.div.class("flex items-start justify-between gap-2").children(
                                h.div.children(
                                  h.h3.class("m-0 text-[14px] font-semibold text-[#1d2327]").children(card.title),
                                  h.div.class("text-[12px] text-[#50575e]").children(card.role)
                                ),
                                WpBadge(h, {
                                  tone: card.healthy ? "success" : "error",
                                  pill: true
                                }).children(card.healthy ? "Healthy" : "Degraded")
                              ),
                              h.div
                                .class(
                                  "rounded border border-[#e0e0e0] bg-white px-2 py-1 font-mono text-[11.5px] text-[#2271b1]"
                                )
                                .children(card.naming)
                            ),
                            h.div.class("mt-3 space-y-1 border-t border-[#e0e0e0] pt-2.5 text-[12px]").children(
                              h.div.class("flex items-center justify-between text-[#1d2327]").children(
                                h.span.class("font-medium").children(`${card.tables} tables`),
                                h.span.class("font-semibold").children(`${card.totalRows} rows`)
                              ),
                              h.div.class("truncate text-[11.5px] text-[#646970]").children(card.detail)
                            )
                          )
                      )
                    )
            ]
          }),

          // Storage & Retention Policy Card
          shardsData &&
            (() => {
              const policy = shardsData.storagePolicy ?? {}
              const offload = shardsData.offloadStats ?? {}
              const maxHotRevisions = policy.maxHotRevisions ?? 3
              const largeBodyKiB = Math.round((policy.largeBodyThresholdBytes ?? 32_768) / 1024)
              const commentsIndexCap = policy.commentsIndexCap ?? 25_000
              const spamRetentionDays = policy.spamRetentionDays ?? 14
              const subscriberBucketSize = policy.subscriberBucketSize ?? 1_000_000
              const telemetryPortBound = policy.telemetryPortBound ?? false
              const policyItems = [
                {
                  id: "rev-packs",
                  label: "Revision Archival",
                  value: `${offload.coldRevisionPacks ?? 0} archive(s)`,
                  meta: `<= ${maxHotRevisions} hot revisions retained inline; older revisions archived to Blob Storage`
                },
                {
                  id: "large-bodies",
                  label: "Large Body Offload",
                  value: `${offload.offloadedBodies ?? 0} blob(s)`,
                  meta: `Bodies > ${largeBodyKiB} KiB spilled to content-addressed Blob Storage`
                },
                {
                  id: "telemetry-port",
                  label: "Telemetry Port",
                  value: telemetryPortBound ? "Bound" : "No-Op",
                  meta: "Request and crawler telemetry routed asynchronously via Telemetry Port"
                },
                {
                  id: "subscriber-partitions",
                  label: "Subscribers Port Partitioning",
                  value: `${(subscriberBucketSize / 1_000_000).toFixed(0)}M / partition`,
                  meta: "Horizontal subscriber partitioning with indexed login lookup"
                },
                {
                  id: "comments-ring",
                  label: "Comments Index Ring Buffer",
                  value: `${commentsIndexCap.toLocaleString()} cap`,
                  meta: "All pending preserved; oldest approved headers pruned cleanly"
                },
                {
                  id: "maintenance-gc",
                  label: "Scheduled Maintenance GC",
                  value: `${spamRetentionDays}-day sweep`,
                  meta: "Auto-purges aged spam/trash, expired transients & 7-day auto-drafts"
                }
              ]
              return WpPostbox(h, {
                id: "zero-bloat-storage-section",
                title: "Storage & Retention Policy",
                icon: ShieldCheck,
                iconClass: "text-[#00a32a]",
                headerAction: WpBadge(h, { tone: "success", pill: true }).children(
                  "Bounded Storage Enforced"
                ),
                bodyClass: "p-[20px]",
                body: h.div.class("grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3").children(
                  policyItems.map((item) =>
                    h.div
                      .key(item.id)
                      .attr("data-storage-policy", item.id)
                      .class("space-y-1 rounded-[3px] border border-[#dcdcde] bg-[#fafafa] p-3.5")
                      .children(
                        h.div.class("flex items-center justify-between gap-2").children(
                          h.span.class("text-[13px] font-semibold text-[#1d2327]").children(item.label),
                          WpBadge(h, { tone: "info", mono: true, class: "bg-white" }).children(item.value)
                        ),
                        h.div.class("text-[11.5px] text-[#50575e]").children(item.meta)
                      )
                  )
                )
              })
            })()
        )
      }
    })
  }
})

export const SiteHealthPage = SiteHealthPageBase.pipe(
  Component.provide(ResyncShardsCommand.layer)
)
