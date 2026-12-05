import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { FileDrop } from "@effect/ui-kit"
import { Cause, Effect, Layer, Schema } from "effect"
import {
  CheckCircle2,
  CloudDownload,
  Copy,
  Cpu,
  Download,
  Plug,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload
} from "lucide"
import {
  type CatalogPluginWire,
  formatFuel,
  formatWasmSize,
  type InstalledPluginWire,
  PLUGIN_CAPABILITY_INFO,
  PluginCapabilitySchema,
  type WalrusInstallResponse
} from "#lib/plugin-ui"
import {
  computeClientFileWalrusBlobId,
  formatShortBlobId,
  isValidWalrusBlobId,
  type WalrusNetwork
} from "#lib/walrus"
import { wpApi } from "#lib/wp-api"
import { typedJson } from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { WpDialog } from "#ui/dialog"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpDescription, WpInput, WpSelect } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpSubsubsub,
  wpListTableClasses,
  type WpRowActionItem
} from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { PluginsListQuery, PluginsTag, PluginUiTag } from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

const BrowserFileSchema = Schema.declare(
  (u): u is File => typeof File !== "undefined" && u instanceof File
)

const WalrusNetworkSchema = Schema.Literals(["mainnet", "testnet"])

export const PluginsPageProps = Schema.Struct({
  initialTab: Schema.optional(Schema.Literals(["installed", "catalog"]))
})
export type PluginsPageProps = typeof PluginsPageProps.Type

const PluginsPageModel = Schema.Struct({
  tab: Schema.Literals(["installed", "catalog"]),
  statusFilter: Schema.Literals(["all", "active", "inactive", "faulted"]),
  search: Schema.String,
  busySlug: Schema.NullOr(Schema.String),
  uploading: Schema.Boolean,
  pendingFile: Schema.NullOr(BrowserFileSchema),
  computingClientBlobId: Schema.Boolean,
  clientWalrusBlobId: Schema.NullOr(Schema.String),
  clientWalrusError: Schema.NullOr(Schema.String),
  verifiedUpload: Schema.NullOr(
    Schema.Struct({
      pluginName: Schema.String,
      clientBlobId: Schema.String,
      serverBlobId: Schema.String,
      matched: Schema.Boolean
    })
  ),
  walrusBlobIdInput: Schema.String,
  walrusNetwork: WalrusNetworkSchema,
  installingWalrus: Schema.Boolean,
  grantDialogPlugin: Schema.NullOr(typedJson<InstalledPluginWire>()),
  selectedGrants: Schema.Array(PluginCapabilitySchema)
})

const PluginsPageMessage = UiSchema.TaggedEnum({
  SwitchedTab: { tab: Schema.Literals(["installed", "catalog"]) },
  SetStatusFilter: { filter: Schema.Literals(["all", "active", "inactive", "faulted"]) },
  UpdatedSearch: { value: Schema.String },
  InstalledCatalog: { slug: Schema.String },
  SucceededInstall: { plugin: typedJson<InstalledPluginWire>() },
  PickedUploadFiles: { files: Schema.Array(BrowserFileSchema) },
  ComputedClientBlobId: { blobId: Schema.String },
  FailedClientBlobId: { message: Schema.String },
  SubmittedPendingUpload: {},
  ClearedPendingUpload: {},
  SucceededUpload: { plugin: typedJson<InstalledPluginWire>() },
  UpdatedWalrusBlobId: { value: Schema.String },
  UpdatedWalrusNetwork: { network: WalrusNetworkSchema },
  SubmittedWalrusInstall: {},
  SucceededWalrusInstall: { result: typedJson<WalrusInstallResponse>() },
  CopiedBlobId: { blobId: Schema.String },
  OpenedGrantDialog: { plugin: typedJson<InstalledPluginWire>() },
  ClosedGrantDialog: {},
  ToggledGrant: { capability: PluginCapabilitySchema, checked: Schema.Boolean },
  ConfirmedActivate: {},
  SucceededActivate: { plugin: typedJson<InstalledPluginWire>() },
  ClickedDeactivate: { slug: Schema.String },
  SucceededDeactivate: { plugin: typedJson<InstalledPluginWire>() },
  ClickedDelete: { slug: Schema.String },
  SucceededDelete: { slug: Schema.String },
  ClickedOpenPluginUi: { slug: Schema.String, page: Schema.optional(Schema.String) },
  FailedAction: { message: Schema.String }
})

class InstallCatalogPluginCommand extends Command.Service<InstallCatalogPluginCommand>()(
  "plugins/InstallCatalog",
  {
    args: { slug: Schema.String },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag]
  }
) {
  static readonly layer = this.toLayer(({ slug }) =>
    wpApi.installCatalogPlugin(slug).pipe(
      Effect.match({
        onSuccess: (plugin) => PluginsPageMessage.SucceededInstall({ plugin }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class ComputeClientBlobIdCommand extends Command.Service<ComputeClientBlobIdCommand>()(
  "plugins/ComputeClientWalrusBlobId",
  {
    args: { file: BrowserFileSchema },
    success: PluginsPageMessage,
    mode: "queue"
  }
) {
  static readonly layer = this.toLayer(({ file }) =>
    computeClientFileWalrusBlobId(file, 1000).pipe(
      Effect.match({
        onSuccess: (blobId) => PluginsPageMessage.ComputedClientBlobId({ blobId }),
        onFailure: (err) => PluginsPageMessage.FailedClientBlobId({ message: err.message })
      })
    )
  )
}

class UploadPluginZipCommand extends Command.Service<UploadPluginZipCommand>()(
  "plugins/UploadZip",
  {
    args: { file: BrowserFileSchema },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag]
  }
) {
  static readonly layer = this.toLayer(({ file }) =>
    wpApi.uploadPluginZip(file).pipe(
      Effect.match({
        onSuccess: (plugin) => PluginsPageMessage.SucceededUpload({ plugin }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class InstallWalrusPluginCommand extends Command.Service<InstallWalrusPluginCommand>()(
  "plugins/InstallWalrus",
  {
    args: {
      blobId: Schema.String,
      network: WalrusNetworkSchema
    },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag]
  }
) {
  static readonly layer = this.toLayer(({ blobId, network }) =>
    wpApi.installWalrusPlugin({ blobId, network }).pipe(
      Effect.match({
        onSuccess: (result) => PluginsPageMessage.SucceededWalrusInstall({ result }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class CopyBlobIdCommand extends Command.Service<CopyBlobIdCommand>()("plugins/CopyBlobId", {
  args: { blobId: Schema.String }
}) {
  static readonly layer = this.toLayer(({ blobId }) =>
    Effect.sync(() => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(blobId)
      }
    })
  )
}

class ActivatePluginCommand extends Command.Service<ActivatePluginCommand>()(
  "plugins/Activate",
  {
    args: {
      slug: Schema.String,
      approvedGrants: Schema.Array(PluginCapabilitySchema)
    },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag, PluginUiTag]
  }
) {
  static readonly layer = this.toLayer(({ slug, approvedGrants }) =>
    wpApi.activatePlugin(slug, approvedGrants).pipe(
      Effect.match({
        onSuccess: (plugin) => PluginsPageMessage.SucceededActivate({ plugin }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class DeactivatePluginCommand extends Command.Service<DeactivatePluginCommand>()(
  "plugins/Deactivate",
  {
    args: { slug: Schema.String },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag, PluginUiTag]
  }
) {
  static readonly layer = this.toLayer(({ slug }) =>
    wpApi.deactivatePlugin(slug).pipe(
      Effect.match({
        onSuccess: (plugin) => PluginsPageMessage.SucceededDeactivate({ plugin }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class DeletePluginCommand extends Command.Service<DeletePluginCommand>()(
  "plugins/Delete",
  {
    args: { slug: Schema.String },
    success: PluginsPageMessage,
    mode: "queue",
    invalidates: () => [PluginsTag, PluginUiTag]
  }
) {
  static readonly layer = this.toLayer(({ slug }) =>
    wpApi.deletePlugin(slug).pipe(
      Effect.match({
        onSuccess: () => PluginsPageMessage.SucceededDelete({ slug }),
        onFailure: (err) => PluginsPageMessage.FailedAction({ message: err.message })
      })
    )
  )
}

function statusBadgeTone(status: InstalledPluginWire["status"]): "success" | "default" | "error" {
  if (status === "active") return "success"
  if (status === "faulted") return "error"
  return "default"
}

function hasAdminSettings(plugin: InstalledPluginWire): boolean {
  return (
    plugin.status === "active" &&
    plugin.approvedGrants.includes("admin_ui") &&
    (plugin.manifest.hooks.adminPages?.length ?? 0) > 0
  )
}

function renderWalrusBlobChip<Msg>(
  h: Html.H<Msg>,
  blobId: string,
  onCopy: Msg
) {
  return h.span
    .attr("data-walrus-blob-id", blobId)
    .class("inline-flex items-center gap-[4px]")
    .children(
      WpBadge(h, { tone: "shard", mono: true })
        .attr("title", `Walrus Blob ID: ${blobId}`)
        .children(`walrus:${formatShortBlobId(blobId)}`),
      WpButton(h, {
        variant: "icon",
        title: `Copy full Walrus Blob ID (${blobId})`,
        ariaLabel: `Copy Walrus Blob ID ${blobId}`,
        onPress: onCopy,
        class: "p-[2px] text-[#2271b1] hover:text-[#135e96]"
      }).children(Icon(h, Copy, { class: "h-3 w-3" }))
    )
}

const PluginsPageBase = Html.component({
  name: "PluginsPage",
  props: PluginsPageProps,
  model: PluginsPageModel,
  message: PluginsPageMessage,
  queries: {
    plugins: {
      query: PluginsListQuery,
      args: () => ({})
    }
  }
}).make({
  init: ($) => ({
    tab: $.props.initialTab ?? "installed",
    statusFilter: "all" as const,
    search: "",
    busySlug: null,
    uploading: false,
    pendingFile: null,
    computingClientBlobId: false,
    clientWalrusBlobId: null,
    clientWalrusError: null,
    verifiedUpload: null,
    walrusBlobIdInput: "",
    walrusNetwork: "mainnet" as WalrusNetwork,
    installingWalrus: false,
    grantDialogPlugin: null,
    selectedGrants: []
  }),
  update: {
    SwitchedTab: ($, { tab }) =>
      $.evolve({ tab }).run(
        AdminNavigation.Plugins.replace({
          search: tab === "catalog" ? { tab: "catalog" } : {}
        }).pipe(Command.asNoop)
      ),
    SetStatusFilter: ($, { filter }) => $.evolve({ statusFilter: filter }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    InstalledCatalog: ($, { slug }) =>
      $.evolve({ busySlug: slug }).run(InstallCatalogPluginCommand.make({ slug })),
    SucceededInstall: ($, { plugin }) =>
      $.evolve({ busySlug: null }).send(
        ToastProvider,
        toastSuccess(`Installed "${plugin.name}" (inactive until capabilities are approved).`)
      ),
    PickedUploadFiles: ($, { files }) => {
      const first = files[0]
      if (!first) return $.model
      return $.evolve({
        pendingFile: first,
        computingClientBlobId: true,
        clientWalrusBlobId: null,
        clientWalrusError: null,
        verifiedUpload: null
      }).run(ComputeClientBlobIdCommand.make({ file: first }))
    },
    ComputedClientBlobId: ($, { blobId }) =>
      $.evolve({
        computingClientBlobId: false,
        clientWalrusBlobId: blobId,
        clientWalrusError: null
      }),
    FailedClientBlobId: ($, { message }) =>
      $.evolve({
        computingClientBlobId: false,
        clientWalrusError: message
      }),
    SubmittedPendingUpload: ($) => {
      const file = $.model.pendingFile
      if (!file || $.model.uploading) return $.model
      return $.evolve({ uploading: true }).run(UploadPluginZipCommand.make({ file }))
    },
    ClearedPendingUpload: ($) =>
      $.evolve({
        pendingFile: null,
        computingClientBlobId: false,
        clientWalrusBlobId: null,
        clientWalrusError: null
      }),
    SucceededUpload: ($, { plugin }) => {
      const clientBlobId = $.model.clientWalrusBlobId
      const serverBlobId = plugin.packageWalrusBlobId ?? plugin.walrusBlobId ?? null
      const verified =
        clientBlobId !== null && serverBlobId !== null
          ? {
              pluginName: plugin.name,
              clientBlobId,
              serverBlobId,
              matched:
                clientBlobId === plugin.packageWalrusBlobId ||
                clientBlobId === plugin.walrusBlobId
            }
          : null
      return $.evolve({
        uploading: false,
        pendingFile: null,
        verifiedUpload: verified
      }).send(
        ToastProvider,
        toastSuccess(
          verified?.matched
            ? `Uploaded "${plugin.name}" — verified Client == Server Walrus Blob ID (${formatShortBlobId(verified.serverBlobId)}).`
            : `Uploaded & validated WASM plugin "${plugin.name}" (${plugin.slug}).`
        )
      )
    },
    UpdatedWalrusBlobId: ($, { value }) => $.evolve({ walrusBlobIdInput: value }),
    UpdatedWalrusNetwork: ($, { network }) => $.evolve({ walrusNetwork: network }),
    SubmittedWalrusInstall: ($) => {
      const blobId = $.model.walrusBlobIdInput.trim()
      if (!isValidWalrusBlobId(blobId)) {
        return $.send(
          ToastProvider,
          toastError("Enter a valid 43-character URL-safe base64 Walrus Blob ID.")
        )
      }
      return $.evolve({ installingWalrus: true }).run(
        InstallWalrusPluginCommand.make({
          blobId,
          network: $.model.walrusNetwork
        })
      )
    },
    SucceededWalrusInstall: ($, { result }) =>
      $.evolve({
        installingWalrus: false,
        walrusBlobIdInput: "",
        tab: "installed"
      }).send(
        ToastProvider,
        toastSuccess(
          `Verified & installed "${result.plugin.name}" from Walrus (${formatShortBlobId(result.verifiedBlobId)}).`
        )
      ),
    CopiedBlobId: ($, { blobId }) =>
      $.run(CopyBlobIdCommand.make({ blobId })).send(
        ToastProvider,
        toastSuccess(`Copied Walrus Blob ID: ${blobId}`)
      ),
    OpenedGrantDialog: ($, { plugin }) =>
      $.evolve({
        grantDialogPlugin: plugin,
        selectedGrants: [...plugin.manifest.capabilities]
      }),
    ClosedGrantDialog: ($) => $.evolve({ grantDialogPlugin: null, selectedGrants: [] }),
    ToggledGrant: ($, { capability, checked }) =>
      $.evolve({
        selectedGrants: (prev) =>
          checked
            ? prev.includes(capability)
              ? prev
              : [...prev, capability]
            : prev.filter((c) => c !== capability)
      }),
    ConfirmedActivate: ($) => {
      const target = $.model.grantDialogPlugin
      if (!target) return $.model
      return $.evolve({ busySlug: target.slug, grantDialogPlugin: null }).run(
        ActivatePluginCommand.make({
          slug: target.slug,
          approvedGrants: [...$.model.selectedGrants]
        })
      )
    },
    SucceededActivate: ($, { plugin }) =>
      $.evolve({ busySlug: null, selectedGrants: [] }).send(
        ToastProvider,
        toastSuccess(
          `Activated "${plugin.name}" with ${plugin.approvedGrants.length} approved capability grant${plugin.approvedGrants.length === 1 ? "" : "s"}.`
        )
      ),
    ClickedDeactivate: ($, { slug }) =>
      $.evolve({ busySlug: slug }).run(DeactivatePluginCommand.make({ slug })),
    SucceededDeactivate: ($, { plugin }) =>
      $.evolve({ busySlug: null }).send(ToastProvider, toastSuccess(`Deactivated "${plugin.name}".`)),
    ClickedDelete: ($, { slug }) =>
      $.evolve({ busySlug: slug }).run(DeletePluginCommand.make({ slug })),
    SucceededDelete: ($, { slug }) =>
      $.evolve({ busySlug: null }).send(ToastProvider, toastSuccess(`Deleted plugin "${slug}".`)),
    ClickedOpenPluginUi: ($, { slug, page }) =>
      $.run(
        AdminNavigation.PluginView.push({
          search: { slug, ...(page ? { page } : {}) }
        }).pipe(Command.asNoop)
      ),
    FailedAction: ($, { message }) =>
      $.evolve({ busySlug: null, uploading: false, installingWalrus: false }).send(
        ToastProvider,
        toastError(message)
      )
  },
  view: (h, model) => {
    const query = h.queries.plugins
    const queryError =
      query._tag === "Failure"
        ? (Cause.squash(query.cause) as { readonly message?: string } | undefined)?.message ||
          "Request failed"
        : null
    const installed: ReadonlyArray<InstalledPluginWire> =
      query._tag === "Success" ? query.value.installed : []
    const catalog: ReadonlyArray<CatalogPluginWire> =
      query._tag === "Success" ? query.value.catalog : []
    const installedSlugs = new Set(installed.map((p) => p.slug))

    const activeCount = installed.filter((p) => p.status === "active").length
    const inactiveCount = installed.filter((p) => p.status === "inactive").length
    const faultedCount = installed.filter((p) => p.status === "faulted").length

    const needle = model.search.trim().toLowerCase()
    const filteredInstalled = installed.filter((p) => {
      if (model.statusFilter !== "all" && p.status !== model.statusFilter) return false
      if (!needle) return true
      return (
        p.name.toLowerCase().includes(needle) ||
        p.slug.toLowerCase().includes(needle) ||
        p.description.toLowerCase().includes(needle) ||
        p.author.toLowerCase().includes(needle) ||
        (p.walrusBlobId?.toLowerCase().includes(needle) ?? false)
      )
    })

    const grantTarget = model.grantDialogPlugin

    return WpAdminShell(h, {
      key: "shell-plugins",
      props: {
        activeSection: "plugins",
        activePath: model.tab === "catalog" ? "plugins:catalog" : "plugins:installed"
      },
      slots: {
        main: h.div.children(
          WpPageHeader(h, {
            title: "Plugins",
            count: installed.length,
            action: {
              label: model.tab === "catalog" ? "Installed Plugins" : "Add New Plugin",
              onClick: PluginsPageMessage.SwitchedTab({
                tab: model.tab === "catalog" ? "installed" : "catalog"
              })
            },
            trailing: WpBadge(h, { tone: "shard" }).children("Tier-1 wasmi + Walrus")
          }),

          WpNavTabs(h, {
            variant: "classic",
            ariaLabel: "Plugins sections",
            items: [
              {
                key: "installed",
                label: `Installed Plugins (${installed.length})`,
                active: model.tab === "installed",
                onClick: PluginsPageMessage.SwitchedTab({ tab: "installed" })
              },
              {
                key: "catalog",
                label: `Plugin Catalog & Upload (${catalog.length})`,
                active: model.tab === "catalog",
                onClick: PluginsPageMessage.SwitchedTab({ tab: "catalog" })
              }
            ]
          }),

          queryError !== null &&
            WpNotice(h, {
              tone: "error",
              children: `Failed to load plugins: ${queryError}`
            }),

          // ---- Tab 1: Installed Plugins ----
          model.tab === "installed" &&
            h.div.class("mt-[12px]").children(
              h.div.class("mb-[10px] flex flex-wrap items-center justify-between gap-[10px]").children(
                WpSubsubsub(h, {
                  items: [
                    {
                      key: "all",
                      label: "All",
                      count: installed.length,
                      active: model.statusFilter === "all",
                      onClick: PluginsPageMessage.SetStatusFilter({ filter: "all" })
                    },
                    {
                      key: "active",
                      label: "Active",
                      count: activeCount,
                      active: model.statusFilter === "active",
                      onClick: PluginsPageMessage.SetStatusFilter({ filter: "active" })
                    },
                    {
                      key: "inactive",
                      label: "Inactive",
                      count: inactiveCount,
                      active: model.statusFilter === "inactive",
                      onClick: PluginsPageMessage.SetStatusFilter({ filter: "inactive" })
                    },
                    ...(faultedCount > 0
                      ? [
                          {
                            key: "faulted",
                            label: "Faulted",
                            count: faultedCount,
                            active: model.statusFilter === "faulted",
                            onClick: PluginsPageMessage.SetStatusFilter({ filter: "faulted" })
                          }
                        ]
                      : [])
                  ]
                }),
                WpSearchBox(h, {
                  value: model.search,
                  placeholder: "Search installed plugins…",
                  onInput: ({ value }) => PluginsPageMessage.UpdatedSearch({ value })
                })
              ),

              WpListTable(h, {
                columns: [
                  { key: "plugin", label: "Plugin" },
                  { key: "status", label: "Status", widthClass: "w-[110px]" },
                  { key: "telemetry", label: "WASM & Walrus", widthClass: "w-[230px]" },
                  { key: "capabilities", label: "Capability Grants", widthClass: "w-[250px]" }
                ],
                loading: query._tag === "Initial",
                loadingMessage: "Loading WASM plugins…",
                empty: filteredInstalled.length === 0,
                emptyMessage:
                  installed.length === 0
                    ? "No WASM plugins installed yet. Open the Plugin Catalog & Upload tab for 1-click installs or Walrus fetch."
                    : "No plugins match the current filter.",
                rows: filteredInstalled.map((plugin) => {
                  const isBusy = model.busySlug === plugin.slug
                  const canOpenUi = hasAdminSettings(plugin)
                  const firstPageId = plugin.manifest.hooks.adminPages?.[0]?.id
                  const rowActions: Array<WpRowActionItem<typeof PluginsPageMessage.Type>> = []

                  if (canOpenUi) {
                    rowActions.push({
                      key: "settings",
                      label: "Settings",
                      icon: Settings,
                      href: AdminRoute.PluginView.href({
                        search: {
                          slug: plugin.slug,
                          ...(firstPageId ? { page: firstPageId } : {})
                        }
                      }),
                      onClick: PluginsPageMessage.ClickedOpenPluginUi({
                        slug: plugin.slug,
                        ...(firstPageId ? { page: firstPageId } : {})
                      })
                    })
                  }

                  if (plugin.status === "active") {
                    rowActions.push({
                      key: "deactivate",
                      label: isBusy ? "Working…" : "Deactivate",
                      onClick: PluginsPageMessage.ClickedDeactivate({ slug: plugin.slug })
                    })
                  } else {
                    rowActions.push({
                      key: "activate",
                      label: isBusy ? "Working…" : "Activate",
                      tone: "success",
                      onClick: PluginsPageMessage.OpenedGrantDialog({ plugin })
                    })
                  }

                  rowActions.push({
                    key: "delete",
                    label: "Delete",
                    tone: "danger",
                    icon: Trash2,
                    onClick: PluginsPageMessage.ClickedDelete({ slug: plugin.slug })
                  })

                  const displayCaps =
                    plugin.status === "active"
                      ? plugin.approvedGrants
                      : plugin.manifest.capabilities

                  return h.tr
                    .key(plugin.slug)
                    .attr("data-plugin-slug", plugin.slug)
                    .attr("data-plugin-status", plugin.status)
                    .class(
                      plugin.status === "active"
                        ? "group border-l-[3px] border-l-[#2271b1] bg-[#f0f6fc]/40"
                        : wpListTableClasses.tr
                    )
                    .children(
                      // Column 1: Plugin Name, Description & Row Actions
                      h.td.class(wpListTableClasses.td).children(
                        h.div.class("flex flex-wrap items-center gap-[6px]").children(
                          h.strong
                            .class("text-[14px] font-semibold text-[#1d2327]")
                            .children(plugin.name),
                          WpBadge(h, { tone: "default", mono: true }).children(
                            `v${plugin.version}`
                          )
                        ),
                        h.p
                          .class("mt-[3px] mb-[4px] text-[13px] leading-[1.45] text-[#50575e]")
                          .children(plugin.description),
                        h.div.class("text-[12px] text-[#646970]").children(
                          `By ${plugin.author} · `,
                          h.code
                            .class("font-[var(--font-editor-mono)] text-[11px]")
                            .children(plugin.slug)
                        ),
                        WpRowActions(h, {
                          alwaysVisible: true,
                          items: rowActions
                        })
                      ),

                      // Column 2: Status
                      h.td.class(wpListTableClasses.td).children(
                        WpBadge(h, { tone: statusBadgeTone(plugin.status) }).children(
                          plugin.status === "active"
                            ? "Active"
                            : plugin.status === "faulted"
                              ? "Faulted"
                              : "Inactive"
                        ),
                        plugin.lastError &&
                          h.p
                            .class("mt-[4px] mb-0 text-[11px] text-[#b32d2e]")
                            .children(plugin.lastError)
                      ),

                      // Column 3: WASM Binary, Walrus Blob ID & Telemetry
                      h.td.class(wpListTableClasses.td).children(
                        h.div.class("flex flex-col gap-[4px] text-[12px]").children(
                          h.span.children(
                            h.strong.class("text-[#1d2327]").children("Binary: "),
                            formatWasmSize(plugin.wasmBytesLen)
                          ),
                          h.span.children(
                            h.strong.class("text-[#1d2327]").children("Fuel used: "),
                            formatFuel(plugin.totalFuelUsed),
                            " · ",
                            h.strong.class("text-[#1d2327]").children("Faults: "),
                            String(plugin.faultCount)
                          ),
                          plugin.walrusBlobId &&
                            renderWalrusBlobChip(
                              h,
                              plugin.walrusBlobId,
                              PluginsPageMessage.CopiedBlobId({ blobId: plugin.walrusBlobId })
                            )
                        )
                      ),

                      // Column 4: Capability Grants
                      h.td.class(wpListTableClasses.td).children(
                        h.div.class("flex flex-wrap gap-[4px]").children(
                          displayCaps.length === 0
                            ? h.span
                                .class("text-[12px] italic text-[#646970]")
                                .children("No grants requested")
                            : displayCaps.map((cap) => {
                                const info = PLUGIN_CAPABILITY_INFO[cap]
                                return WpBadge(h, {
                                  tone: plugin.status === "active" ? info.badgeTone : "default",
                                  mono: true
                                })
                                  .key(cap)
                                  .attr("title", info.description)
                                  .children(cap)
                              })
                        ),
                        plugin.status !== "active" &&
                          plugin.manifest.capabilities.length > 0 &&
                          h.p
                            .class("mt-[4px] mb-0 text-[11px] italic text-[#646970]")
                            .children("Requested (pending approval)")
                      )
                    )
                })
              })
            ),

          // ---- Tab 2: Plugin Catalog, Walrus Fetch & Upload ----
          model.tab === "catalog" &&
            h.div.class("mt-[14px]").children(
              WpNotice(h, {
                tone: "info",
                children:
                  "Tier-1 WASM plugins execute inside a fuel-metered wasmi sandbox with content-addressed Walrus Blob IDs, deny-by-default capability grants, and zero raw HTML/JS admin UI."
              }),

              // Pre-Bundled Catalog Cards
              h.div
                .class("mt-[14px] grid grid-cols-1 gap-[16px] lg:grid-cols-3")
                .children(
                  catalog.map((item) => {
                    const alreadyInstalled =
                      item.installed === true || installedSlugs.has(item.slug)
                    const isBusy = model.busySlug === item.slug
                    return h.div
                      .key(item.slug)
                      .attr("data-catalog-slug", item.slug)
                      .children(
                        WpPostbox(h, {
                          title: item.name,
                          icon: Plug,
                          headerAction: WpBadge(h, { tone: "shard", mono: true }).children(
                            formatWasmSize(item.wasmBytesLen)
                          ),
                          class: "mb-0 flex h-full flex-col",
                          body: h.div.class("flex flex-col gap-[10px]").children(
                            h.p
                              .class("m-0 text-[13px] leading-[1.5] text-[#50575e]")
                              .children(item.description),
                            h.div.class("text-[12px] text-[#646970]").children(
                              `v${item.version} · By ${item.author} · `,
                              h.code
                                .class("font-[var(--font-editor-mono)] text-[11px]")
                                .children(item.slug)
                            ),
                            item.walrusBlobId &&
                              h.div.class("flex items-center gap-[6px]").children(
                                renderWalrusBlobChip(
                                  h,
                                  item.walrusBlobId,
                                  PluginsPageMessage.CopiedBlobId({ blobId: item.walrusBlobId })
                                )
                              ),
                            h.div.children(
                              h.div
                                .class(
                                  "mb-[4px] text-[11px] font-semibold tracking-wide text-[#646970] uppercase"
                                )
                                .children("Requested Capabilities"),
                              h.div.class("flex flex-wrap gap-[4px]").children(
                                item.manifest.capabilities.map((cap) =>
                                  WpBadge(h, {
                                    tone: PLUGIN_CAPABILITY_INFO[cap].badgeTone,
                                    mono: true
                                  })
                                    .key(cap)
                                    .children(cap)
                                )
                              )
                            ),
                            h.div.class("text-[12px] text-[#50575e]").children(
                              item.manifest.hooks.shortcodes &&
                                item.manifest.hooks.shortcodes.length > 0 &&
                                h.div.children(
                                  h.strong("Shortcodes: "),
                                  item.manifest.hooks.shortcodes.map((s) => `[${s}]`).join(", ")
                                ),
                              item.manifest.hooks.blocks &&
                                item.manifest.hooks.blocks.length > 0 &&
                                h.div.children(
                                  h.strong("Blocks: "),
                                  item.manifest.hooks.blocks.join(", ")
                                ),
                              item.manifest.hooks.restNamespace &&
                                h.div.children(
                                  h.strong("REST: "),
                                  `/wp-json/${item.manifest.hooks.restNamespace}/*`
                                )
                            )
                          ),
                          footer: h.div
                            .class("flex items-center justify-between gap-[8px]")
                            .children(
                              alreadyInstalled
                                ? WpBadge(h, { tone: "success" }).children(
                                    Icon(h, CheckCircle2, { class: "h-3 w-3" }),
                                    h.span("Installed")
                                  )
                                : WpBadge(h, { tone: "default" }).children("Ready to install"),
                              alreadyInstalled
                                ? WpButton(h, {
                                    variant: "secondary",
                                    size: "sm",
                                    onPress: PluginsPageMessage.SwitchedTab({ tab: "installed" })
                                  }).children("Manage")
                                : WpButton(h, {
                                    variant: "primary",
                                    size: "sm",
                                    id: `install-catalog-${item.slug}`,
                                    loading: isBusy,
                                    disabled: model.busySlug !== null,
                                    onPress: PluginsPageMessage.InstalledCatalog({
                                      slug: item.slug
                                    })
                                  }).children(
                                    Icon(h, Download, { class: "h-3.5 w-3.5" }),
                                    h.span("Install Plugin")
                                  )
                            )
                        })
                      )
                  })
                ),

              // Dynamic Install from Walrus Postbox
              h.div.class("mt-[20px] grid grid-cols-1 gap-[16px] lg:grid-cols-2").children(
                WpPostbox(h, {
                  title: "Install from Walrus (Trustless Blob Verification)",
                  icon: CloudDownload,
                  class: "mb-0",
                  body: h.form
                    .on("submit", PluginsPageMessage.SubmittedWalrusInstall(), {
                      preventDefault: "always"
                    })
                    .children(
                      WpDescription(h, { class: "mt-0 mb-[8px]" }).children(
                        "Fetch a `.zip` WASM plugin package directly from a Walrus aggregator. The Worker recomputes the Walrus Blob ID via Rust WASM and rejects any tampered payload before unpacking."
                      ),
                      WpFormTable(h, {
                        rows: [
                          WpFormRow(h, {
                            key: "walrus-blob-id",
                            label: "Walrus Blob ID",
                            htmlFor: "walrus-blob-id-input",
                            description: "43-character URL-safe base64 Walrus Blob ID.",
                            control: WpInput(h, {
                              id: "walrus-blob-id-input",
                              size: "full",
                              mono: true,
                              value: model.walrusBlobIdInput,
                              placeholder: "e.g. 9vK8...43chars...",
                              disabled: model.installingWalrus,
                              onUpdate: ({ value }) =>
                                PluginsPageMessage.UpdatedWalrusBlobId({ value })
                            })
                          }),
                          WpFormRow(h, {
                            key: "walrus-network",
                            label: "Network",
                            htmlFor: "walrus-network-select",
                            control: WpSelect(h, {
                              id: "walrus-network-select",
                              value: model.walrusNetwork,
                              disabled: model.installingWalrus,
                              options: [
                                { value: "mainnet", label: "Mainnet · 1000 shards" },
                                { value: "testnet", label: "Testnet · 1000 shards" }
                              ],
                              onChange: ({ value }) =>
                                PluginsPageMessage.UpdatedWalrusNetwork({
                                  network: value === "testnet" ? "testnet" : "mainnet"
                                })
                            })
                          })
                        ]
                      }),
                      WpSubmitRow(h, { class: "pt-[12px]" }).children(
                        WpButton(h, {
                          type: "submit",
                          variant: "primary",
                          id: "walrus-install-btn",
                          loading: model.installingWalrus,
                          disabled: model.installingWalrus || model.walrusBlobIdInput.trim() === ""
                        }).children(
                          Icon(h, CloudDownload, { class: "h-4 w-4" }),
                          h.span("Fetch, Verify & Install")
                        )
                      )
                    )
                }),

                // Third-Party .zip / .wasm Uploader with Client-Side Walrus Blob ID Encoding
                WpPostbox(h, {
                  title: "Upload WASM Plugin (.zip) & Client Walrus Encoder",
                  icon: Upload,
                  class: "mb-0",
                  body: h.div.children(
                    WpDescription(h, { class: "mt-0 mb-[12px]" }).children(
                      "Select a `.zip` plugin bundle (`plugin.json` + `plugin.wasm`) or `.wasm` binary. Your browser immediately computes its 1000-shard Walrus Blob ID locally via WASM before uploading."
                    ),
                    FileDrop(h, {
                      key: "plugin-zip-drop",
                      props: {
                        accept: [".zip", ".wasm", "application/zip", "application/wasm"],
                        multiple: false,
                        disabled: model.uploading
                      },
                      onEmit: {
                        Picked: ({ files }) =>
                          PluginsPageMessage.PickedUploadFiles({ files: [...files] }),
                        Rejected: () =>
                          PluginsPageMessage.FailedAction({
                            message: "Please select a .zip plugin archive or .wasm file."
                          })
                      },
                      view: (drop) =>
                        drop
                          .root(
                            h.div.class(
                              "flex flex-col items-center justify-center gap-[8px] rounded-[4px] border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] px-[20px] py-[22px] text-center transition-colors hover:border-[#2271b1] hover:bg-[#f0f6fc]/40"
                            )
                          )
                          .children(
                            Icon(h, Upload, { class: "h-7 w-7 text-[#2271b1]" }),
                            h.div
                              .class("text-[14px] font-semibold text-[#1d2327]")
                              .children(
                                model.uploading
                                  ? "Validating & uploading WASM bundle…"
                                  : model.pendingFile
                                    ? `Selected: ${model.pendingFile.name} (${formatWasmSize(model.pendingFile.size)})`
                                    : "Drop a plugin .zip archive (or .wasm) here"
                              ),
                            drop
                              .trigger(
                                h.button
                                  .attrs({ type: "button", id: "plugin-zip-select-btn" })
                                  .prop("disabled", model.uploading)
                                  .class(wpButtonVariants({ variant: "secondary" }))
                              )
                              .children("Select .zip / .wasm File")
                          )
                    }),

                    // Client-Side Walrus Blob ID Preview (before upload!)
                    (model.computingClientBlobId ||
                      model.clientWalrusBlobId !== null ||
                      model.clientWalrusError !== null) &&
                      h.div
                        .class(
                          "mt-[12px] rounded-[3px] border border-[#c5d9ed] bg-[#f0f6fc] px-[12px] py-[10px] text-[12px]"
                        )
                        .children(
                          model.computingClientBlobId &&
                            h.div
                              .class("text-[#135e96]")
                              .children("Computing client-side Walrus Blob ID in browser WASM…"),
                          model.clientWalrusBlobId !== null &&
                            h.div.class("flex flex-col gap-[6px]").children(
                              h.div.class("flex flex-wrap items-center justify-between gap-[8px]").children(
                                h.span.class("font-semibold text-[#1d2327]").children(
                                  "Client Walrus Blob ID:"
                                ),
                                renderWalrusBlobChip(
                                  h,
                                  model.clientWalrusBlobId,
                                  PluginsPageMessage.CopiedBlobId({
                                    blobId: model.clientWalrusBlobId
                                  })
                                )
                              ),
                              h.code
                                .attr("data-client-walrus-blob-id", model.clientWalrusBlobId)
                                .class(
                                  "block break-all rounded-[2px] border border-[#c5d9ed] bg-white px-[8px] py-[4px] font-[var(--font-editor-mono)] text-[11px] text-[#1d2327]"
                                )
                                .children(model.clientWalrusBlobId),
                              model.pendingFile !== null &&
                                h.div.class("mt-[4px] flex flex-wrap items-center gap-[8px]").children(
                                  model.pendingFile.name.toLowerCase().endsWith(".zip")
                                    ? WpButton(h, {
                                        variant: "primary",
                                        size: "sm",
                                        id: "plugin-zip-upload-btn",
                                        loading: model.uploading,
                                        disabled: model.uploading,
                                        onPress: PluginsPageMessage.SubmittedPendingUpload()
                                      }).children(
                                        Icon(h, ShieldCheck, { class: "h-3.5 w-3.5" }),
                                        h.span("Upload & Verify Bundle")
                                      )
                                    : WpBadge(h, { tone: "info" }).children(
                                        "Client-encoded raw .wasm (bundle with plugin.json in a .zip to upload)"
                                      ),
                                  WpButton(h, {
                                    variant: "link",
                                    onPress: PluginsPageMessage.ClearedPendingUpload()
                                  }).children("Clear")
                                )
                            ),
                          model.clientWalrusError !== null &&
                            h.div
                              .class("text-[#8a2424]")
                              .children(model.clientWalrusError)
                        ),

                    // Post-upload Client == Server Walrus Blob ID Verification Banner
                    model.verifiedUpload !== null &&
                      h.div.class("mt-[12px]").children(
                        WpNotice(h, {
                          tone: model.verifiedUpload.matched ? "success" : "warning",
                          class: "my-0",
                          children: h.div.class("flex flex-col gap-[4px]").children(
                            h.div.class("flex flex-wrap items-center gap-[6px]").children(
                              WpBadge(h, {
                                tone: model.verifiedUpload.matched ? "success" : "warning"
                              }).children(
                                Icon(h, ShieldCheck, { class: "h-3 w-3" }),
                                h.span(
                                  model.verifiedUpload.matched
                                    ? "Verified: Client == Server Walrus Blob ID"
                                    : "Uploaded (check package vs binary Blob ID)"
                                )
                              ),
                              h.strong.children(model.verifiedUpload.pluginName)
                            ),
                            h.span
                              .class("font-[var(--font-editor-mono)] text-[11px] text-[#50575e]")
                              .children(`Server Blob ID: ${model.verifiedUpload.serverBlobId}`)
                          )
                        })
                      )
                  )
                })
              )
            ),

          // ---- Capability Grant Approval Modal (`WpDialog`) ----
          WpDialog(h, {
            key: "plugin-grant-dialog",
            open: grantTarget !== null,
            size: "md",
            title: grantTarget
              ? `Approve Capabilities — ${grantTarget.name}`
              : "Approve Capabilities",
            onClose: () => PluginsPageMessage.ClosedGrantDialog(),
            body: grantTarget
              ? h.div.class("overflow-y-auto px-5 py-4").children(
                  WpNotice(h, {
                    tone: "warning",
                    class: "mt-0 mb-[14px]",
                    children: h.div.class("flex items-start gap-[8px]").children(
                      Icon(h, ShieldAlert, { class: "mt-[2px] h-4 w-4 shrink-0 text-[#996800]" }),
                      h.span(
                        "Review every capability requested by this plugin before activating. Unchecked capabilities remain strictly denied at the wasmi host boundary."
                      )
                    )
                  }),

                  // Sandbox execution bounds summary
                  h.div
                    .class(
                      "mb-[14px] flex flex-wrap items-center gap-[10px] rounded-[3px] border border-[#dcdcde] bg-[#f6f7f7] px-[12px] py-[8px] text-[12px] text-[#50575e]"
                    )
                    .children(
                      Icon(h, Cpu, { class: "h-4 w-4 text-[#2271b1]" }),
                      h.span.children(
                        `Fuel cap: ${formatFuel(grantTarget.manifest.execution.fuelPerCall)}/call`
                      ),
                      h.span.class("text-[#c3c4c7]").children("·"),
                      h.span.children(
                        `Max memory: ${grantTarget.manifest.execution.maxMemoryPages} pages`
                      ),
                      h.span.class("text-[#c3c4c7]").children("·"),
                      h.code
                        .class("font-[var(--font-editor-mono)] text-[11px]")
                        .children(
                          grantTarget.walrusBlobId
                            ? `walrus:${formatShortBlobId(grantTarget.walrusBlobId)}`
                            : `sha256:${grantTarget.wasmSha256.slice(0, 12)}`
                        )
                    ),

                  // Capability checklist
                  grantTarget.manifest.capabilities.length === 0
                    ? WpDescription(h).children(
                        "This plugin does not request any elevated capabilities."
                      )
                    : h.div.class("flex flex-col gap-[10px]").children(
                        grantTarget.manifest.capabilities.map((cap) => {
                          const info = PLUGIN_CAPABILITY_INFO[cap]
                          const checked = model.selectedGrants.includes(cap)
                          return h.div
                            .key(cap)
                            .attr("data-grant-capability", cap)
                            .class(
                              "rounded-[3px] border border-[#dcdcde] bg-white px-[12px] py-[10px]"
                            )
                            .children(
                              WpCheckbox(h, {
                                id: `grant-cb-${cap.replace(/[^a-z0-9]/gi, "-")}`,
                                checked,
                                alignTop: true,
                                onChange: ({ checked: next }) =>
                                  PluginsPageMessage.ToggledGrant({
                                    capability: cap,
                                    checked: next
                                  }),
                                label: h.div.class("flex flex-col gap-[3px]").children(
                                  h.div.class("flex flex-wrap items-center gap-[6px]").children(
                                    h.strong
                                      .class("text-[13px] font-semibold text-[#1d2327]")
                                      .children(info.label),
                                    WpBadge(h, { tone: info.badgeTone, mono: true }).children(cap)
                                  ),
                                  h.span
                                    .class("text-[12px] leading-[1.45] text-[#646970]")
                                    .children(info.description)
                                )
                              })
                            )
                        })
                      )
                )
              : h.div,
            footer: h.div.class("flex items-center justify-end gap-[8px]").children(
              WpButton(h, {
                variant: "secondary",
                onPress: PluginsPageMessage.ClosedGrantDialog()
              }).children("Cancel"),
              WpButton(h, {
                variant: "primary",
                id: "plugin-approve-activate-btn",
                onPress: PluginsPageMessage.ConfirmedActivate()
              }).children(
                Icon(h, ShieldCheck, { class: "h-4 w-4" }),
                h.span("Approve Grants & Activate")
              )
            )
          })
        )
      }
    })
  }
})

export const PluginsPage = PluginsPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      InstallCatalogPluginCommand.layer,
      ComputeClientBlobIdCommand.layer,
      UploadPluginZipCommand.layer,
      InstallWalrusPluginCommand.layer,
      CopyBlobIdCommand.layer,
      ActivatePluginCommand.layer,
      DeactivatePluginCommand.layer,
      DeletePluginCommand.layer
    )
  )
)
