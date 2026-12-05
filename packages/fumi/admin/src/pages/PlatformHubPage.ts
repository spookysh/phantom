import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import {
  ArrowRightLeft,
  Code2,
  Cookie,
  Copy,
  Download,
  Inbox,
  Mail,
  Send,
  Shield,
  Sparkles
} from "lucide"
import { wpApi } from "#lib/wp-api"
import {
  typedJson,
  type EdgeSecurityPolicy,
  type EmailProvider,
  type PlatformFeatureFlags,
  type PublicEmailDeliveryConfig,
  type RedirectMatchType,
  type RedirectStatusCode,
  type SecurityHeaderPreset,
  type SiteCodeInjectionConfig,
  type SiteCookieBannerConfig
} from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpFieldLabel, WpInput, WpSelect, WpTextarea } from "#ui/input"
import { WpListTable, WpRowActions, wpListTableClasses } from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import {
  CodeInjectionTag,
  CookieBannerTag,
  EmailTag,
  FormsTag,
  PlatformFeaturesTag,
  PlatformFormSubmissionsQuery,
  PlatformRedirectsQuery,
  RedirectsTag,
  SecurityTag
} from "~/queries"
import { AdminNavigation } from "~/routes"

export type PlatformHubTab = "overview" | "redirects" | "security" | "forms" | "code" | "email"

export const PlatformHubPageProps = Schema.Struct({
  initialTab: Schema.optional(
    Schema.Literals(["overview", "redirects", "security", "forms", "code", "email"])
  )
})

const PlatformHubModel = Schema.Struct({
  tab: Schema.Literals(["overview", "redirects", "security", "forms", "code", "email"]),
  loading: Schema.Boolean,
  saving: Schema.Boolean,

  // 1. Features
  features: typedJson<PlatformFeatureFlags>(),

  // 2. Redirect draft
  redirectFrom: Schema.String,
  redirectTo: Schema.String,
  redirectStatus: Schema.Literals([301, 302, 307, 308, 410]),
  redirectMatchType: Schema.Literals(["exact", "prefix", "regex"]),
  redirectPreserveQuery: Schema.Boolean,
  redirectNote: Schema.String,

  // 3. Security & Shield
  headerPreset: Schema.Literals(["balanced", "strict", "off"]),
  blockXmlRpc: Schema.Boolean,
  blockAiCrawlers: Schema.Boolean,
  disableComments: Schema.Boolean,
  loginSlug: Schema.String,
  blockedIpsText: Schema.String,
  customRobotsTxt: Schema.String,

  // 4. Forms Inbox filter
  formsSlugFilter: Schema.String,

  // 5. Code Injection & Cookie Banner
  codeHead: Schema.String,
  codeBodyOpen: Schema.String,
  codeFooter: Schema.String,
  cookieEnabled: Schema.Boolean,
  cookieMessage: Schema.String,
  cookieAcceptLabel: Schema.String,
  cookiePolicyUrl: Schema.String,

  // 6. Email Delivery
  emailProvider: Schema.Literals(["none", "resend", "postmark", "webhook"]),
  emailFromName: Schema.String,
  emailFromEmail: Schema.String,
  emailNotifyEmail: Schema.String,
  emailWebhookUrl: Schema.String,
  emailApiKey: Schema.String,
  emailHasApiKey: Schema.Boolean,
  emailTestTo: Schema.String
})

const PlatformHubMessage = UiSchema.TaggedEnum({
  SetTab: { tab: Schema.Literals(["overview", "redirects", "security", "forms", "code", "email"]) },
  LoadedAll: {
    features: typedJson<PlatformFeatureFlags>(),
    security: typedJson<EdgeSecurityPolicy>(),
    codeInjection: typedJson<SiteCodeInjectionConfig>(),
    cookieBanner: typedJson<SiteCookieBannerConfig>(),
    email: typedJson<PublicEmailDeliveryConfig>()
  },
  FailedLoad: { message: Schema.String },

  // Features
  ToggledFeature: { key: Schema.String, checked: Schema.Boolean },
  SavedFeatures: {},

  // Redirects
  UpdatedRedirectFrom: { value: Schema.String },
  UpdatedRedirectTo: { value: Schema.String },
  UpdatedRedirectStatus: { value: Schema.String },
  UpdatedRedirectMatchType: { value: Schema.String },
  ToggledRedirectPreserveQuery: { checked: Schema.Boolean },
  UpdatedRedirectNote: { value: Schema.String },
  SubmittedRedirect: {},
  DeletedRedirect: { id: Schema.String },

  // Security
  UpdatedHeaderPreset: { value: Schema.String },
  ToggledBlockXmlRpc: { checked: Schema.Boolean },
  ToggledBlockAiCrawlers: { checked: Schema.Boolean },
  ToggledDisableComments: { checked: Schema.Boolean },
  UpdatedLoginSlug: { value: Schema.String },
  UpdatedBlockedIps: { value: Schema.String },
  UpdatedCustomRobots: { value: Schema.String },
  SavedSecurity: {},

  // Forms
  UpdatedFormsSlugFilter: { value: Schema.String },
  DeletedSubmission: { id: Schema.String },
  CopiedShortcode: { text: Schema.String },

  // Code & Cookies
  UpdatedCodeHead: { value: Schema.String },
  UpdatedCodeBodyOpen: { value: Schema.String },
  UpdatedCodeFooter: { value: Schema.String },
  SavedCodeInjection: {},
  ToggledCookieEnabled: { checked: Schema.Boolean },
  UpdatedCookieMessage: { value: Schema.String },
  UpdatedCookieAcceptLabel: { value: Schema.String },
  UpdatedCookiePolicyUrl: { value: Schema.String },
  SavedCookieBanner: {},

  // Email
  UpdatedEmailProvider: { value: Schema.String },
  UpdatedEmailFromName: { value: Schema.String },
  UpdatedEmailFromEmail: { value: Schema.String },
  UpdatedEmailNotifyEmail: { value: Schema.String },
  UpdatedEmailWebhookUrl: { value: Schema.String },
  UpdatedEmailApiKey: { value: Schema.String },
  UpdatedEmailTestTo: { value: Schema.String },
  SavedEmail: {},
  SentTestEmail: {},

  ActionSucceeded: {
    message: Schema.String,
    clearRedirect: Schema.optional(Schema.Boolean),
    updatedHasApiKey: Schema.optional(Schema.Boolean)
  },
  ActionFailed: { message: Schema.String }
})

const DEFAULT_FEATURES: PlatformFeatureFlags = {
  seo: true,
  toc: true,
  externalLinks: true,
  forms: true,
  llmsTxt: true,
  redirects: true,
  security: true
}

class LoadPlatformConfigCommand extends Command.Service<LoadPlatformConfigCommand>()(
  "platform/LoadAll",
  {
    success: PlatformHubMessage,
    mode: "switch"
  }
) {
  static readonly layer = this.toLayer(() =>
    Effect.all(
      {
        features: wpApi.getPlatformFeatures(),
        security: wpApi.getSecurityPolicy(),
        codeInjection: wpApi.getCodeInjection(),
        cookieBanner: wpApi.getCookieBanner(),
        email: wpApi.getEmailConfig()
      },
      { concurrency: "unbounded" }
    ).pipe(
      Effect.match({
        onSuccess: (res) => PlatformHubMessage.LoadedAll(res),
        onFailure: (err) => PlatformHubMessage.FailedLoad({ message: err.message })
      })
    )
  )
}

class SaveFeaturesCommand extends Command.Service<SaveFeaturesCommand>()("platform/SaveFeatures", {
  args: { features: typedJson<PlatformFeatureFlags>() },
  success: PlatformHubMessage,
  mode: "queue",
  invalidates: () => [PlatformFeaturesTag]
}) {
  static readonly layer = this.toLayer(({ features }) =>
    wpApi.updatePlatformFeatures(features).pipe(
      Effect.match({
        onSuccess: () =>
          PlatformHubMessage.ActionSucceeded({ message: "Platform feature flags saved." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class CreateRedirectCommand extends Command.Service<CreateRedirectCommand>()(
  "platform/CreateRedirect",
  {
    args: {
      sourcePattern: Schema.String,
      targetUrl: Schema.String,
      statusCode: Schema.Literals([301, 302, 307, 308, 410]),
      matchType: Schema.Literals(["exact", "prefix", "regex"]),
      preserveQuery: Schema.Boolean,
      note: Schema.String
    },
    success: PlatformHubMessage,
    mode: "queue",
    invalidates: () => [RedirectsTag]
  }
) {
  static readonly layer = this.toLayer((args) =>
    wpApi.createRedirect(args).pipe(
      Effect.match({
        onSuccess: (rule) =>
          PlatformHubMessage.ActionSucceeded({
            message: `Edge redirect ${rule.statusCode} ${rule.sourcePattern} -> ${rule.targetUrl} saved.`,
            clearRedirect: true
          }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class DeleteRedirectCommand extends Command.Service<DeleteRedirectCommand>()(
  "platform/DeleteRedirect",
  {
    args: { id: Schema.String },
    success: PlatformHubMessage,
    mode: "queue",
    invalidates: () => [RedirectsTag]
  }
) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.deleteRedirect(id).pipe(
      Effect.match({
        onSuccess: () => PlatformHubMessage.ActionSucceeded({ message: "Redirect rule deleted." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class SaveSecurityCommand extends Command.Service<SaveSecurityCommand>()("platform/SaveSecurity", {
  args: { patch: typedJson<Partial<Omit<EdgeSecurityPolicy, "version">>>() },
  success: PlatformHubMessage,
  mode: "queue",
  invalidates: () => [SecurityTag]
}) {
  static readonly layer = this.toLayer(({ patch }) =>
    wpApi.updateSecurityPolicy(patch).pipe(
      Effect.match({
        onSuccess: () =>
          PlatformHubMessage.ActionSucceeded({
            message: "Edge security policy & shield synced to KV."
          }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class DeleteSubmissionCommand extends Command.Service<DeleteSubmissionCommand>()(
  "platform/DeleteSubmission",
  {
    args: { id: Schema.String },
    success: PlatformHubMessage,
    mode: "queue",
    invalidates: () => [FormsTag]
  }
) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.deleteFormSubmission(id).pipe(
      Effect.match({
        onSuccess: () => PlatformHubMessage.ActionSucceeded({ message: "Submission deleted." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class SaveCodeInjectionCommand extends Command.Service<SaveCodeInjectionCommand>()(
  "platform/SaveCodeInjection",
  {
    args: { config: typedJson<SiteCodeInjectionConfig>() },
    success: PlatformHubMessage,
    mode: "queue",
    invalidates: () => [CodeInjectionTag]
  }
) {
  static readonly layer = this.toLayer(({ config }) =>
    wpApi.updateCodeInjection(config).pipe(
      Effect.match({
        onSuccess: () =>
          PlatformHubMessage.ActionSucceeded({ message: "Code injection snippets saved." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class SaveCookieBannerCommand extends Command.Service<SaveCookieBannerCommand>()(
  "platform/SaveCookieBanner",
  {
    args: { config: typedJson<SiteCookieBannerConfig>() },
    success: PlatformHubMessage,
    mode: "queue",
    invalidates: () => [CookieBannerTag]
  }
) {
  static readonly layer = this.toLayer(({ config }) =>
    wpApi.updateCookieBanner(config).pipe(
      Effect.match({
        onSuccess: () =>
          PlatformHubMessage.ActionSucceeded({ message: "Cookie banner configuration saved." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class SaveEmailCommand extends Command.Service<SaveEmailCommand>()("platform/SaveEmail", {
  args: {
    patch: typedJson<{
      readonly provider: EmailProvider
      readonly fromEmail: string
      readonly fromName: string
      readonly apiKey?: string | undefined
      readonly webhookUrl: string
      readonly notifyEmail: string
    }>()
  },
  success: PlatformHubMessage,
  mode: "queue",
  invalidates: () => [EmailTag]
}) {
  static readonly layer = this.toLayer(({ patch }) =>
    wpApi.updateEmailConfig(patch).pipe(
      Effect.match({
        onSuccess: (cfg) =>
          PlatformHubMessage.ActionSucceeded({
            message: "Email delivery settings saved.",
            updatedHasApiKey: cfg.hasApiKey
          }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class SendTestEmailCommand extends Command.Service<SendTestEmailCommand>()(
  "platform/SendTestEmail",
  {
    args: { to: Schema.String },
    success: PlatformHubMessage,
    mode: "queue"
  }
) {
  static readonly layer = this.toLayer(({ to }) =>
    wpApi.sendTestEmail(to.trim() || undefined).pipe(
      Effect.match({
        onSuccess: () => PlatformHubMessage.ActionSucceeded({ message: "Test email dispatched." }),
        onFailure: (err) => PlatformHubMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class CopyShortcodeCommand extends Command.Service<CopyShortcodeCommand>()(
  "platform/CopyShortcode",
  {
    args: { text: Schema.String }
  }
) {
  static readonly layer = this.toLayer(({ text }) =>
    Effect.sync(() => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(text)
      }
    })
  )
}

const FEATURE_META: ReadonlyArray<{
  readonly key: keyof PlatformFeatureFlags
  readonly label: string
  readonly description: string
}> = [
  { key: "seo", label: "SEO & Schema.org JSON-LD", description: "OpenGraph, Twitter Cards, canonical tags, and WebSite/BlogPosting JSON-LD." },
  { key: "toc", label: "Table of Contents ([spooky_toc])", description: "Auto-injects heading anchors and renders semantic table of contents." },
  { key: "externalLinks", label: "External Links & Lazy Media", description: "Adds rel=\"noopener noreferrer\" on external links and lazy-loading on images." },
  { key: "forms", label: "Built-In Forms", description: "HMAC-protected [spooky_form] submissions written directly to Extension Storage." },
  { key: "llmsTxt", label: "AI Discovery (/llms.txt)", description: "Publishes cached Markdown directory of posts and pages at /llms.txt." },
  { key: "redirects", label: "Route Redirects", description: "Evaluates 301/302/307/308/410 rules in Route Store before rendering." },
  { key: "security", label: "Edge Security & AI Shield", description: "Response headers, XML-RPC block, AI scraper blocker, and edge /robots.txt." }
]

const PlatformHubPageBase = Html.component({
  name: "PlatformHubPage",
  props: PlatformHubPageProps,
  model: PlatformHubModel,
  message: PlatformHubMessage,
  queries: {
    redirects: {
      query: PlatformRedirectsQuery,
      args: () => ({})
    },
    submissions: {
      query: PlatformFormSubmissionsQuery,
      args: ({ model }) => ({
        ...(model.formsSlugFilter.trim() ? { slug: model.formsSlugFilter.trim() } : {})
      })
    }
  }
}).make({
  init: ($) =>
    $.set({
      tab: $.props.initialTab ?? "overview",
      loading: true,
      saving: false,
      features: DEFAULT_FEATURES,
      redirectFrom: "",
      redirectTo: "",
      redirectStatus: 301 as const,
      redirectMatchType: "exact" as const,
      redirectPreserveQuery: true,
      redirectNote: "",
      headerPreset: "balanced" as const,
      blockXmlRpc: true,
      blockAiCrawlers: false,
      disableComments: false,
      loginSlug: "",
      blockedIpsText: "",
      customRobotsTxt: "",
      formsSlugFilter: "",
      codeHead: "",
      codeBodyOpen: "",
      codeFooter: "",
      cookieEnabled: false,
      cookieMessage: "We use essential cookies to keep this site fast and secure.",
      cookieAcceptLabel: "Accept",
      cookiePolicyUrl: "",
      emailProvider: "none" as const,
      emailFromName: "",
      emailFromEmail: "",
      emailNotifyEmail: "",
      emailWebhookUrl: "",
      emailApiKey: "",
      emailHasApiKey: false,
      emailTestTo: ""
    }).run(LoadPlatformConfigCommand.make()),
  update: {
    SetTab: ($, { tab }) =>
      $.evolve({ tab }).run(
        AdminNavigation.PlatformHub.replace({ search: { tab } }).pipe(Command.asNoop)
      ),
    LoadedAll: ($, { features, security, codeInjection, cookieBanner, email }) =>
      $.evolve({
        loading: false,
        features,
        headerPreset: security.headerPreset,
        blockXmlRpc: security.blockXmlRpc,
        blockAiCrawlers: security.blockAiCrawlers,
        disableComments: security.disableComments === true,
        loginSlug: security.loginSlug ?? "",
        blockedIpsText: security.blockedIps.join("\n"),
        customRobotsTxt: security.customRobotsTxt ?? "",
        codeHead: codeInjection.head ?? "",
        codeBodyOpen: codeInjection.bodyOpen ?? "",
        codeFooter: codeInjection.footer ?? "",
        cookieEnabled: cookieBanner.enabled,
        cookieMessage: cookieBanner.message,
        cookieAcceptLabel: cookieBanner.acceptLabel,
        cookiePolicyUrl: cookieBanner.policyUrl ?? "",
        emailProvider: email.provider,
        emailFromName: email.fromName,
        emailFromEmail: email.fromEmail,
        emailNotifyEmail: email.notifyEmail,
        emailWebhookUrl: email.webhookUrl,
        emailHasApiKey: email.hasApiKey
      }),
    FailedLoad: ($, { message }) =>
      $.evolve({ loading: false }).send(ToastProvider, toastError(message)),

    ToggledFeature: ($, { key, checked }) =>
      $.evolve({
        features: { ...$.model.features, [key]: checked } as PlatformFeatureFlags
      }),
    SavedFeatures: ($) =>
      $.evolve({ saving: true }).run(SaveFeaturesCommand.make({ features: $.model.features })),

    UpdatedRedirectFrom: ($, { value }) => $.evolve({ redirectFrom: value }),
    UpdatedRedirectTo: ($, { value }) => $.evolve({ redirectTo: value }),
    UpdatedRedirectStatus: ($, { value }) => {
      const n = Number(value)
      const statusCode: RedirectStatusCode =
        n === 302 || n === 307 || n === 308 || n === 410 ? n : 301
      return $.evolve({ redirectStatus: statusCode })
    },
    UpdatedRedirectMatchType: ($, { value }) => {
      const matchType: RedirectMatchType =
        value === "prefix" || value === "regex" ? value : "exact"
      return $.evolve({ redirectMatchType: matchType })
    },
    ToggledRedirectPreserveQuery: ($, { checked }) => $.evolve({ redirectPreserveQuery: checked }),
    UpdatedRedirectNote: ($, { value }) => $.evolve({ redirectNote: value }),
    SubmittedRedirect: ($) => {
      if ($.model.saving) return $.model
      if (!$.model.redirectFrom.trim()) {
        return $.send(ToastProvider, toastError("Source path is required (e.g. /old-post)."))
      }
      if ($.model.redirectStatus !== 410 && !$.model.redirectTo.trim()) {
        return $.send(ToastProvider, toastError("Target URL is required (e.g. /new-post)."))
      }
      return $.evolve({ saving: true }).run(
        CreateRedirectCommand.make({
          sourcePattern: $.model.redirectFrom.trim(),
          targetUrl: $.model.redirectTo.trim(),
          statusCode: $.model.redirectStatus,
          matchType: $.model.redirectMatchType,
          preserveQuery: $.model.redirectPreserveQuery,
          note: $.model.redirectNote.trim()
        })
      )
    },
    DeletedRedirect: ($, { id }) =>
      $.evolve({ saving: true }).run(DeleteRedirectCommand.make({ id })),

    UpdatedHeaderPreset: ($, { value }) => {
      const headerPreset: SecurityHeaderPreset =
        value === "strict" || value === "off" ? value : "balanced"
      return $.evolve({ headerPreset })
    },
    ToggledBlockXmlRpc: ($, { checked }) => $.evolve({ blockXmlRpc: checked }),
    ToggledBlockAiCrawlers: ($, { checked }) => $.evolve({ blockAiCrawlers: checked }),
    ToggledDisableComments: ($, { checked }) => $.evolve({ disableComments: checked }),
    UpdatedLoginSlug: ($, { value }) => $.evolve({ loginSlug: value }),
    UpdatedBlockedIps: ($, { value }) => $.evolve({ blockedIpsText: value }),
    UpdatedCustomRobots: ($, { value }) => $.evolve({ customRobotsTxt: value }),
    SavedSecurity: ($) => {
      const blockedIps = $.model.blockedIpsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      return $.evolve({ saving: true }).run(
        SaveSecurityCommand.make({
          patch: {
            headerPreset: $.model.headerPreset,
            blockXmlRpc: $.model.blockXmlRpc,
            blockAiCrawlers: $.model.blockAiCrawlers,
            disableComments: $.model.disableComments,
            loginSlug: $.model.loginSlug.trim(),
            blockedIps,
            customRobotsTxt: $.model.customRobotsTxt
          }
        })
      )
    },

    UpdatedFormsSlugFilter: ($, { value }) => $.evolve({ formsSlugFilter: value }),
    DeletedSubmission: ($, { id }) =>
      $.evolve({ saving: true }).run(DeleteSubmissionCommand.make({ id })),
    CopiedShortcode: ($, { text }) =>
      $.run(CopyShortcodeCommand.make({ text }).pipe(Command.asNoop)).send(
        ToastProvider,
        toastSuccess("Shortcode copied to clipboard.")
      ),

    UpdatedCodeHead: ($, { value }) => $.evolve({ codeHead: value }),
    UpdatedCodeBodyOpen: ($, { value }) => $.evolve({ codeBodyOpen: value }),
    UpdatedCodeFooter: ($, { value }) => $.evolve({ codeFooter: value }),
    SavedCodeInjection: ($) =>
      $.evolve({ saving: true }).run(
        SaveCodeInjectionCommand.make({
          config: {
            head: $.model.codeHead,
            bodyOpen: $.model.codeBodyOpen,
            footer: $.model.codeFooter
          }
        })
      ),
    ToggledCookieEnabled: ($, { checked }) => $.evolve({ cookieEnabled: checked }),
    UpdatedCookieMessage: ($, { value }) => $.evolve({ cookieMessage: value }),
    UpdatedCookieAcceptLabel: ($, { value }) => $.evolve({ cookieAcceptLabel: value }),
    UpdatedCookiePolicyUrl: ($, { value }) => $.evolve({ cookiePolicyUrl: value }),
    SavedCookieBanner: ($) =>
      $.evolve({ saving: true }).run(
        SaveCookieBannerCommand.make({
          config: {
            enabled: $.model.cookieEnabled,
            message: $.model.cookieMessage,
            acceptLabel: $.model.cookieAcceptLabel,
            ...($.model.cookiePolicyUrl.trim() ? { policyUrl: $.model.cookiePolicyUrl.trim() } : {})
          }
        })
      ),

    UpdatedEmailProvider: ($, { value }) => {
      const provider: EmailProvider =
        value === "resend" || value === "postmark" || value === "webhook" ? value : "none"
      return $.evolve({ emailProvider: provider })
    },
    UpdatedEmailFromName: ($, { value }) => $.evolve({ emailFromName: value }),
    UpdatedEmailFromEmail: ($, { value }) => $.evolve({ emailFromEmail: value }),
    UpdatedEmailNotifyEmail: ($, { value }) => $.evolve({ emailNotifyEmail: value }),
    UpdatedEmailWebhookUrl: ($, { value }) => $.evolve({ emailWebhookUrl: value }),
    UpdatedEmailApiKey: ($, { value }) => $.evolve({ emailApiKey: value }),
    UpdatedEmailTestTo: ($, { value }) => $.evolve({ emailTestTo: value }),
    SavedEmail: ($) =>
      $.evolve({ saving: true }).run(
        SaveEmailCommand.make({
          patch: {
            provider: $.model.emailProvider,
            fromEmail: $.model.emailFromEmail.trim(),
            fromName: $.model.emailFromName.trim(),
            ...($.model.emailApiKey.trim() ? { apiKey: $.model.emailApiKey.trim() } : {}),
            webhookUrl: $.model.emailWebhookUrl.trim(),
            notifyEmail: $.model.emailNotifyEmail.trim()
          }
        })
      ),
    SentTestEmail: ($) =>
      $.evolve({ saving: true }).run(SendTestEmailCommand.make({ to: $.model.emailTestTo })),

    ActionSucceeded: ($, { message, clearRedirect, updatedHasApiKey }) =>
      $.evolve({
        saving: false,
        ...(clearRedirect
          ? { redirectFrom: "", redirectTo: "", redirectNote: "" }
          : {}),
        ...(updatedHasApiKey !== undefined
          ? { emailHasApiKey: updatedHasApiKey, emailApiKey: "" }
          : {})
      }).send(ToastProvider, toastSuccess(message)),
    ActionFailed: ($, { message }) =>
      $.evolve({ saving: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const redirects = h.queries.redirects._tag === "Success" ? h.queries.redirects.value : []
    const submissions = h.queries.submissions._tag === "Success" ? h.queries.submissions.value : []
    const csvHref = model.formsSlugFilter.trim()
      ? `/wp-json/wp-cf/v1/platform/forms/export.csv?slug=${encodeURIComponent(model.formsSlugFilter.trim())}`
      : "/wp-json/wp-cf/v1/platform/forms/export.csv"

    return WpAdminShell(h, {
      key: "shell-platform-hub",
      props: { activeSection: "platform", activePath: `platform:${model.tab}` },
      slots: {
        main: h.div.attr("id", "wp-platform-hub").class("max-w-[1200px] space-y-[16px]").children(
          WpPageHeader(h, {
            title: "Platform Extensions",
            trailing: WpBadge(h, { tone: "success", pill: true }).children("Fumi Platform Engine")
          }),

          WpNavTabs(h, {
            variant: "classic",
            ariaLabel: "Platform extension tabs",
            items: [
              {
                key: "overview",
                label: "Overview",
                active: model.tab === "overview",
                onClick: PlatformHubMessage.SetTab({ tab: "overview" })
              },
              {
                key: "redirects",
                label: `Redirects (${redirects.length})`,
                active: model.tab === "redirects",
                onClick: PlatformHubMessage.SetTab({ tab: "redirects" })
              },
              {
                key: "security",
                label: "Security & Shield",
                active: model.tab === "security",
                onClick: PlatformHubMessage.SetTab({ tab: "security" })
              },
              {
                key: "forms",
                label: `Forms Inbox (${submissions.length})`,
                active: model.tab === "forms",
                onClick: PlatformHubMessage.SetTab({ tab: "forms" })
              },
              {
                key: "code",
                label: "Code & Cookies",
                active: model.tab === "code",
                onClick: PlatformHubMessage.SetTab({ tab: "code" })
              },
              {
                key: "email",
                label: "Email Delivery",
                active: model.tab === "email",
                onClick: PlatformHubMessage.SetTab({ tab: "email" })
              }
            ]
          }),

          // ===================================================================
          // TAB 1: Overview & Feature Toggles
          // ===================================================================
          model.tab === "overview" &&
            WpPostbox(h, {
              title: "Tier-0 Built-In Platform Modules",
              icon: Sparkles,
              headerAction: h.div.class("flex items-center gap-[8px]").children(
                h.a
                  .attrs({ href: "/llms.txt", target: "_blank", rel: "noopener" })
                  .class("text-[12px] text-[#2271b1] no-underline hover:underline")
                  .children("/llms.txt"),
                h.a
                  .attrs({ href: "/robots.txt", target: "_blank", rel: "noopener" })
                  .class("text-[12px] text-[#2271b1] no-underline hover:underline")
                  .children("/robots.txt")
              ),
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", PlatformHubMessage.SavedFeatures(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: FEATURE_META.map((feat) =>
                      WpFormRow(h, {
                        key: feat.key,
                        label: feat.label,
                        description: feat.description,
                        control: WpCheckbox(h, {
                          id: `feature-${feat.key}`,
                          checked: model.features[feat.key],
                          label: model.features[feat.key] ? "Enabled" : "Disabled",
                          onChange: ({ checked }) =>
                            PlatformHubMessage.ToggledFeature({ key: feat.key, checked })
                        })
                      })
                    )
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "platform-save-features-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.saving
                    }).children("Save Feature Toggles")
                  )
                )
            }),

          // ===================================================================
          // TAB 2: Route Redirects
          // ===================================================================
          model.tab === "redirects" && [
            WpPostbox(h, {
              title: "Add Redirect Rule",
              icon: ArrowRightLeft,
              headerAction: WpBadge(h, { tone: "shard" }).children("Route Store · redirects:<siteId>"),
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", PlatformHubMessage.SubmittedRedirect(), { preventDefault: "always" })
                .class("space-y-[12px]")
                .children(
                  h.div.class("grid grid-cols-1 gap-[10px] md:grid-cols-[1fr_1fr_110px_110px]").children(
                    h.div.children(
                      WpFieldLabel(h, { htmlFor: "redirect-from", variant: "compact" }).children(
                        "Source Path"
                      ),
                      WpInput(h, {
                        id: "redirect-from",
                        type: "text",
                        size: "full",
                        mono: true,
                        placeholder: "/old-slug or /blog/*",
                        value: model.redirectFrom,
                        onUpdate: ({ value }) => PlatformHubMessage.UpdatedRedirectFrom({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { htmlFor: "redirect-to", variant: "compact" }).children(
                        "Target URL"
                      ),
                      WpInput(h, {
                        id: "redirect-to",
                        type: "text",
                        size: "full",
                        mono: true,
                        placeholder: "/new-slug or https://...",
                        value: model.redirectTo,
                        onUpdate: ({ value }) => PlatformHubMessage.UpdatedRedirectTo({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { htmlFor: "redirect-status", variant: "compact" }).children(
                        "Status"
                      ),
                      WpSelect(h, {
                        id: "redirect-status",
                        value: String(model.redirectStatus),
                        onChange: ({ value }) => PlatformHubMessage.UpdatedRedirectStatus({ value }),
                        class: "w-full",
                        options: [
                          { value: "301", label: "301 Perm" },
                          { value: "302", label: "302 Temp" },
                          { value: "307", label: "307 Temp" },
                          { value: "308", label: "308 Perm" },
                          { value: "410", label: "410 Gone" }
                        ]
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { htmlFor: "redirect-match-type", variant: "compact" }).children(
                        "Match"
                      ),
                      WpSelect(h, {
                        id: "redirect-match-type",
                        value: model.redirectMatchType,
                        onChange: ({ value }) =>
                          PlatformHubMessage.UpdatedRedirectMatchType({ value }),
                        class: "w-full",
                        options: [
                          { value: "exact", label: "Exact" },
                          { value: "prefix", label: "Prefix" },
                          { value: "regex", label: "Regex" }
                        ]
                      })
                    )
                  ),
                  h.div.class("flex flex-wrap items-center justify-between gap-[10px]").children(
                    WpCheckbox(h, {
                      checked: model.redirectPreserveQuery,
                      label: "Preserve query string parameters",
                      onChange: ({ checked }) =>
                        PlatformHubMessage.ToggledRedirectPreserveQuery({ checked })
                    }),
                    WpButton(h, {
                      id: "redirect-add-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.saving
                    }).children("Add Redirect Rule")
                  )
                )
            }),

            WpListTable(h, {
              columns: [
                { key: "source", label: "Source Pattern" },
                { key: "target", label: "Target URL" },
                { key: "status", label: "Status", widthClass: "w-[90px]" },
                { key: "match", label: "Match", widthClass: "w-[100px]" }
              ],
              empty: redirects.length === 0,
              emptyMessage: "No edge redirect rules configured yet.",
              rows: redirects.map((rule) =>
                h.tr
                  .key(rule.id)
                  .attr("data-redirect-id", rule.id)
                  .class(wpListTableClasses.tr)
                  .children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div
                        .class("font-[var(--font-editor-mono)] text-[12.5px] font-semibold text-[#1d2327]")
                        .children(rule.sourcePattern),
                      WpRowActions(h, {
                        items: [
                          {
                            key: "delete",
                            label: "Delete",
                            tone: "danger",
                            onClick: PlatformHubMessage.DeletedRedirect({ id: rule.id })
                          }
                        ]
                      })
                    ),
                    h.td
                      .class(`${wpListTableClasses.td} font-[var(--font-editor-mono)] text-[12.5px]`)
                      .children(rule.targetUrl || "—"),
                    h.td.class(wpListTableClasses.td).children(
                      WpBadge(h, {
                        tone: rule.statusCode === 410 ? "error" : "info",
                        mono: true
                      }).children(String(rule.statusCode))
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      WpBadge(h, { tone: "default" }).children(rule.matchType)
                    )
                  )
              )
            })
          ],

          // ===================================================================
          // TAB 3: Security & Shield
          // ===================================================================
          model.tab === "security" &&
            WpPostbox(h, {
              title: "Security, Headers & AI Crawler Shield",
              icon: Shield,
              headerAction: WpBadge(h, { tone: "shard" }).children("Route Store · security:<siteId>"),
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", PlatformHubMessage.SavedSecurity(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        label: "Security Headers Preset",
                        htmlFor: "sec-header-preset",
                        description: "Controls HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, and Permissions-Policy.",
                        control: WpSelect(h, {
                          id: "sec-header-preset",
                          value: model.headerPreset,
                          onChange: ({ value }) =>
                            PlatformHubMessage.UpdatedHeaderPreset({ value }),
                          class: "w-[220px]",
                          options: [
                            { value: "balanced", label: "Balanced (Recommended)" },
                            { value: "strict", label: "Strict" },
                            { value: "off", label: "Off" }
                          ]
                        })
                      }),
                      WpFormRow(h, {
                        label: "AI Training Crawler Shield",
                        description: "Blocks training scrapers (GPTBot, CCBot, Bytespider, Amazonbot, Google-Extended) with 403 at the edge while keeping live citation bots (PerplexityBot, ChatGPT-User) allowed.",
                        control: WpCheckbox(h, {
                          id: "sec-block-ai",
                          checked: model.blockAiCrawlers,
                          label: "Block AI training crawlers before rendering",
                          onChange: ({ checked }) =>
                            PlatformHubMessage.ToggledBlockAiCrawlers({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        label: "XML-RPC Protection",
                        control: WpCheckbox(h, {
                          id: "sec-block-xmlrpc",
                          checked: model.blockXmlRpc,
                          label: "Hard-block /xmlrpc.php with 403 Forbidden",
                          onChange: ({ checked }) =>
                            PlatformHubMessage.ToggledBlockXmlRpc({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Global Disable Comments",
                        description: "Suppresses frontend comment blocks/feeds and blocks public comment POSTs with 403 at the edge.",
                        control: WpCheckbox(h, {
                          id: "sec-disable-comments",
                          checked: model.disableComments,
                          label: "Disable all comments site-wide",
                          onChange: ({ checked }) =>
                            PlatformHubMessage.ToggledDisableComments({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Stealth Login Slug",
                        htmlFor: "sec-login-slug",
                        description: "Optional custom login path (e.g. /secret-login). When set, /wp-login.php returns 404 at the edge.",
                        control: WpInput(h, {
                          id: "sec-login-slug",
                          type: "text",
                          size: "regular",
                          mono: true,
                          placeholder: "/wp-login.php (default)",
                          value: model.loginSlug,
                          onUpdate: ({ value }) => PlatformHubMessage.UpdatedLoginSlug({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "IP / CIDR Deny List",
                        htmlFor: "sec-blocked-ips",
                        description: "One IP, prefix, or IPv4 CIDR per line. Blocked at the request router.",
                        control: WpTextarea(h, {
                          id: "sec-blocked-ips",
                          rows: 3,
                          mono: true,
                          placeholder: "203.0.113.0/24",
                          value: model.blockedIpsText,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedBlockedIps({ value }),
                          class: "max-w-[30em]"
                        })
                      }),
                      WpFormRow(h, {
                        label: "Custom robots.txt Rules",
                        htmlFor: "sec-custom-robots",
                        control: WpTextarea(h, {
                          id: "sec-custom-robots",
                          rows: 3,
                          mono: true,
                          placeholder: "Disallow: /private/",
                          value: model.customRobotsTxt,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedCustomRobots({ value }),
                          class: "max-w-[30em]"
                        })
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "platform-save-security-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.saving
                    }).children("Save Security Policy")
                  )
                )
            }),

          // ===================================================================
          // TAB 4: Forms Inbox (Extension Storage)
          // ===================================================================
          model.tab === "forms" && [
            WpPostbox(h, {
              title: "Built-In Forms",
              icon: Inbox,
              headerAction: h.a
                .attrs({ href: csvHref, download: "form-submissions.csv" })
                .class(wpButtonVariants({ variant: "secondary", size: "sm" }))
                .children(Icon(h, Download, { class: "h-3.5 w-3.5" }), h.span("Export CSV")),
              bodyClass: "flex flex-wrap items-center justify-between gap-[12px] p-[16px]",
              body: [
                h.div.class("flex flex-wrap items-center gap-[8px]").children(
                  h.span.class("text-[13px] text-[#50575e]").children("Embed shortcode:"),
                  h.code
                    .class(
                      "rounded-[2px] border border-[#c3c4c7] bg-[#f6f7f7] px-[8px] py-[4px] font-[var(--font-editor-mono)] text-[12px] text-[#1d2327]"
                    )
                    .children('[spooky_form slug="contact" title="Contact Us"]'),
                  WpButton(h, {
                    variant: "secondary",
                    size: "sm",
                    onPress: PlatformHubMessage.CopiedShortcode({
                      text: '[spooky_form slug="contact" title="Contact Us"]'
                    })
                  }).children(Icon(h, Copy, { class: "h-3.5 w-3.5" }), h.span("Copy"))
                ),
                WpInput(h, {
                  type: "search",
                  placeholder: "Filter by form slug (e.g. contact)…",
                  value: model.formsSlugFilter,
                  onUpdate: ({ value }) => PlatformHubMessage.UpdatedFormsSlugFilter({ value }),
                  class: "w-[240px]"
                })
              ]
            }),

            WpListTable(h, {
              columns: [
                { key: "slug", label: "Form", widthClass: "w-[130px]" },
                { key: "fields", label: "Submitted Fields" },
                { key: "date", label: "Submitted At", widthClass: "w-[170px]" }
              ],
              empty: submissions.length === 0,
              emptyMessage: "No form submissions recorded in Extension Storage yet.",
              rows: submissions.map((sub) =>
                h.tr.key(sub.id).class(wpListTableClasses.tr).children(
                  h.td.class(wpListTableClasses.td).children(
                    WpBadge(h, { tone: "info", mono: true }).children(sub.slug),
                    WpRowActions(h, {
                      items: [
                        {
                          key: "delete",
                          label: "Delete",
                          tone: "danger",
                          onClick: PlatformHubMessage.DeletedSubmission({ id: sub.id })
                        }
                      ]
                    })
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    h.div.class("space-y-[2px] text-[12.5px]").children(
                      ...Object.entries(sub.fields).map(([k, v]) =>
                        h.div.key(k).children(
                          h.strong.class("text-[#1d2327]").children(`${k}: `),
                          h.span(v)
                        )
                      )
                    )
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    sub.submittedAt ? sub.submittedAt.slice(0, 19).replace("T", " ") : "—"
                  )
                )
              )
            })
          ],

          // ===================================================================
          // TAB 5: Code Injection & Cookie Banner
          // ===================================================================
          model.tab === "code" && [
            WpPostbox(h, {
              title: "Code Injection (Cached at Edge)",
              icon: Code2,
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", PlatformHubMessage.SavedCodeInjection(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        label: "Site <head>",
                        htmlFor: "code-head",
                        description: "Injected before </head> (analytics, verification meta tags, fonts).",
                        control: WpTextarea(h, {
                          id: "code-head",
                          rows: 4,
                          mono: true,
                          value: model.codeHead,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedCodeHead({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "After <body>",
                        htmlFor: "code-body",
                        control: WpTextarea(h, {
                          id: "code-body",
                          rows: 3,
                          mono: true,
                          value: model.codeBodyOpen,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedCodeBodyOpen({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Site Footer",
                        htmlFor: "code-footer",
                        description: "Injected before </body>.",
                        control: WpTextarea(h, {
                          id: "code-footer",
                          rows: 4,
                          mono: true,
                          value: model.codeFooter,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedCodeFooter({ value })
                        })
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "platform-save-code-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.saving
                    }).children("Save Code Snippets")
                  )
                )
            }),

            WpPostbox(h, {
              title: "Cookie Consent Banner (<2 KB Zero-Dependency)",
              icon: Cookie,
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", PlatformHubMessage.SavedCookieBanner(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        label: "Enable Banner",
                        description: "Injects zero bytes on public pages when disabled.",
                        control: WpCheckbox(h, {
                          id: "cookie-enabled",
                          checked: model.cookieEnabled,
                          label: "Show opt-in GDPR / CCPA cookie banner",
                          onChange: ({ checked }) =>
                            PlatformHubMessage.ToggledCookieEnabled({ checked })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Banner Message",
                        htmlFor: "cookie-message",
                        control: WpTextarea(h, {
                          id: "cookie-message",
                          rows: 2,
                          value: model.cookieMessage,
                          onInput: ({ value }) => PlatformHubMessage.UpdatedCookieMessage({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Accept Button Label",
                        htmlFor: "cookie-accept-label",
                        control: WpInput(h, {
                          id: "cookie-accept-label",
                          type: "text",
                          size: "regular",
                          value: model.cookieAcceptLabel,
                          onUpdate: ({ value }) =>
                            PlatformHubMessage.UpdatedCookieAcceptLabel({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Privacy Policy URL",
                        htmlFor: "cookie-policy-url",
                        control: WpInput(h, {
                          id: "cookie-policy-url",
                          type: "text",
                          size: "regular",
                          placeholder: "/privacy-policy",
                          value: model.cookiePolicyUrl,
                          onUpdate: ({ value }) =>
                            PlatformHubMessage.UpdatedCookiePolicyUrl({ value })
                        })
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "platform-save-cookie-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.saving
                    }).children("Save Cookie Banner")
                  )
                )
            })
          ],

          // ===================================================================
          // TAB 6: Transactional Email Delivery
          // ===================================================================
          model.tab === "email" &&
            WpPostbox(h, {
              title: "Transactional Email Delivery",
              icon: Mail,
              headerAction: model.emailHasApiKey
                ? WpBadge(h, { tone: "success", pill: true }).children("API Key Saved")
                : WpBadge(h, { tone: "default", pill: true }).children("No API Key"),
              bodyClass: "space-y-[16px] p-[16px]",
              body: [
                WpNotice(h, {
                  tone: "info",
                  class: "my-0",
                  children:
                    "API keys are write-only and scrubbed on read. Verified form submissions notify your inbox asynchronously via the Mailer Port."
                }),
                h.form
                  .on("submit", PlatformHubMessage.SavedEmail(), { preventDefault: "always" })
                  .children(
                    WpFormTable(h, {
                      rows: [
                        WpFormRow(h, {
                          label: "Provider",
                          htmlFor: "email-provider",
                          control: WpSelect(h, {
                            id: "email-provider",
                            value: model.emailProvider,
                            onChange: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailProvider({ value }),
                            class: "w-[220px]",
                            options: [
                              { value: "none", label: "None (Disabled)" },
                              { value: "resend", label: "Resend" },
                              { value: "postmark", label: "Postmark" },
                              { value: "webhook", label: "Custom Webhook" }
                            ]
                          })
                        }),
                        WpFormRow(h, {
                          label: "From Name",
                          htmlFor: "email-from-name",
                          control: WpInput(h, {
                            id: "email-from-name",
                            type: "text",
                            size: "regular",
                            placeholder: "Spooky Edge Journal",
                            value: model.emailFromName,
                            onUpdate: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailFromName({ value })
                          })
                        }),
                        WpFormRow(h, {
                          label: "From Email",
                          htmlFor: "email-from-email",
                          control: WpInput(h, {
                            id: "email-from-email",
                            type: "email",
                            size: "regular",
                            placeholder: "noreply@example.com",
                            value: model.emailFromEmail,
                            onUpdate: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailFromEmail({ value })
                          })
                        }),
                        WpFormRow(h, {
                          label: "Form Notification Inbox",
                          htmlFor: "email-notify",
                          control: WpInput(h, {
                            id: "email-notify",
                            type: "email",
                            size: "regular",
                            placeholder: "admin@example.com",
                            value: model.emailNotifyEmail,
                            onUpdate: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailNotifyEmail({ value })
                          })
                        }),
                        WpFormRow(h, {
                          label: "API Key (Write-Only)",
                          htmlFor: "email-api-key",
                          description: model.emailHasApiKey
                            ? "Leave blank to keep the currently saved API key."
                            : "Stored securely in Content Store & Route Store.",
                          control: WpInput(h, {
                            id: "email-api-key",
                            type: "password",
                            size: "regular",
                            placeholder: model.emailHasApiKey ? "•••••••• (saved)" : "re_...",
                            value: model.emailApiKey,
                            onUpdate: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailApiKey({ value })
                          })
                        }),
                        WpFormRow(h, {
                          label: "Webhook URL",
                          htmlFor: "email-webhook-url",
                          control: WpInput(h, {
                            id: "email-webhook-url",
                            type: "url",
                            size: "regular",
                            placeholder: "https://hooks.example.com/email",
                            value: model.emailWebhookUrl,
                            onUpdate: ({ value }) =>
                              PlatformHubMessage.UpdatedEmailWebhookUrl({ value })
                          })
                        })
                      ]
                    }),
                    WpSubmitRow(h, { class: "pt-[12px]" }).children(
                      WpButton(h, {
                        id: "platform-save-email-btn",
                        type: "submit",
                        variant: "primary",
                        loading: model.saving
                      }).children("Save Email Settings")
                    )
                  ),
                h.div
                  .class("flex flex-wrap items-center gap-[8px] border-t border-[#dcdcde] pt-[14px]")
                  .children(
                    WpInput(h, {
                      type: "email",
                      size: "regular",
                      placeholder: "Recipient for test email (optional)",
                      value: model.emailTestTo,
                      onUpdate: ({ value }) => PlatformHubMessage.UpdatedEmailTestTo({ value })
                    }),
                    WpButton(h, {
                      id: "platform-send-test-email-btn",
                      variant: "secondary",
                      loading: model.saving,
                      onPress: PlatformHubMessage.SentTestEmail()
                    }).children(Icon(h, Send, { class: "h-3.5 w-3.5" }), h.span("Send Test Email"))
                  )
              ]
            })
        )
      }
    })
  }
})

const PlatformCommandsCore = Layer.mergeAll(
  LoadPlatformConfigCommand.layer,
  SaveFeaturesCommand.layer,
  CreateRedirectCommand.layer,
  DeleteRedirectCommand.layer,
  SaveSecurityCommand.layer,
  DeleteSubmissionCommand.layer
)

const PlatformCommandsExtras = Layer.mergeAll(
  SaveCodeInjectionCommand.layer,
  SaveCookieBannerCommand.layer,
  SaveEmailCommand.layer,
  SendTestEmailCommand.layer,
  CopyShortcodeCommand.layer
)

export const PlatformHubPage = PlatformHubPageBase.pipe(
  Component.provide(PlatformCommandsCore),
  Component.provide(PlatformCommandsExtras)
)
