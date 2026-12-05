import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Option, Schema } from "effect"
import { CheckCircle2, Eye, EyeOff } from "lucide"
import { wpApi } from "#lib/wp-api"
import { WpUserMeSchema } from "#lib/wp-types"
import { WpAuthCard } from "#ui/auth-card"
import { WpButton } from "#ui/button"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpDescription, WpFieldLabel, WpInput } from "#ui/input"
import { WpNotice } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { CommentsTag, PostsTag, StatusTag } from "~/queries"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { AdminNavigation, AdminRoute } from "~/routes"

// ===========================================================================
// 1. Famous 5-Minute Installation Screen (`/wp-admin/install.php`)
// ===========================================================================

const InstallModel = Schema.Struct({
  siteTitle: Schema.String,
  username: Schema.String,
  password: Schema.String,
  showPassword: Schema.Boolean,
  email: Schema.String,
  discourageSearchEngines: Schema.Boolean,
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String)
})

const InstallMessage = UiSchema.TaggedEnum({
  UpdatedSiteTitle: { value: Schema.String },
  UpdatedUsername: { value: Schema.String },
  UpdatedPassword: { value: Schema.String },
  ToggledShowPassword: {},
  UpdatedEmail: { value: Schema.String },
  ToggledDiscourage: { checked: Schema.Boolean },
  SubmittedInstall: {},
  SucceededInstall: {
    user: WpUserMeSchema,
    restNonce: Schema.String,
    siteTitle: Schema.String
  },
  FailedInstall: { message: Schema.String }
})

class InstallSiteCommand extends Command.Service<InstallSiteCommand>()("auth/InstallSite", {
  args: {
    siteTitle: Schema.String,
    username: Schema.String,
    password: Schema.String,
    email: Schema.String,
    blogPublic: Schema.Boolean
  },
  success: InstallMessage,
  mode: "switch",
  invalidates: () => [StatusTag, PostsTag, CommentsTag]
}) {
  static readonly layer = this.toLayer((args) =>
    wpApi.installSite(args).pipe(
      Effect.match({
        onSuccess: (res) =>
          InstallMessage.SucceededInstall({
            user: res.user,
            restNonce: res.restNonce,
            siteTitle: args.siteTitle
          }),
        onFailure: (err) => InstallMessage.FailedInstall({ message: err.message })
      })
    )
  )
}

function passwordStrengthLabel(pw: string): { readonly label: string; readonly color: string; readonly bg: string } {
  if (pw.length === 0) return { label: "Strength indicator", color: "#50575e", bg: "#f0f0f1" }
  if (pw.length < 6) return { label: "Very weak", color: "#8a2424", bg: "#facfd2" }
  if (pw.length < 10) return { label: "Medium", color: "#705300", bg: "#fcf9e8" }
  return { label: "Strong", color: "#005c12", bg: "#edfaef" }
}

const InstallPageBase = Html.component({
  name: "InstallPage",
  props: Schema.Struct({}),
  model: InstallModel,
  message: InstallMessage
}).make({
  init: () => ({
    siteTitle: "My Spooky Site",
    username: "admin",
    password: "",
    showPassword: false,
    email: "admin@example.com",
    discourageSearchEngines: false,
    submitting: false,
    error: null
  }),
  update: {
    UpdatedSiteTitle: ($, { value }) => $.evolve({ siteTitle: value, error: null }),
    UpdatedUsername: ($, { value }) => $.evolve({ username: value, error: null }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value, error: null }),
    ToggledShowPassword: ($) => $.evolve({ showPassword: (v) => !v }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    ToggledDiscourage: ($, { checked }) => $.evolve({ discourageSearchEngines: checked }),
    SubmittedInstall: ($) => {
      if ($.model.submitting) return $.model
      if (!$.model.siteTitle.trim() || !$.model.username.trim() || !$.model.password || !$.model.email.trim()) {
        return $.evolve({ error: "Please fill in Site Title, Username, Password, and Email." })
      }
      return $.evolve({ submitting: true, error: null }).run(
        InstallSiteCommand.make({
          siteTitle: $.model.siteTitle.trim(),
          username: $.model.username.trim(),
          password: $.model.password,
          email: $.model.email.trim(),
          blogPublic: !$.model.discourageSearchEngines
        })
      )
    },
    SucceededInstall: ($, { user, restNonce, siteTitle }) =>
      $.evolve({ submitting: false })
        .send(SessionProvider, SessionMessage.AppliedAuthSuccess({ user, restNonce, siteTitle }))
        .send(ToastProvider, toastSuccess("Site installed successfully!"))
        .run(AdminNavigation.DashboardSlash.replace().pipe(Command.asNoop)),
    FailedInstall: ($, { message }) =>
      $.evolve({ submitting: false, error: message }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const strength = passwordStrengthLabel(model.password)
    return WpAuthCard(h, {
      variant: "install",
      children: [
        h.h1
          .class("m-0 border-b border-[#dcdcde] pb-[12px] text-[24px] font-normal leading-[1.3] text-[#1d2327]")
          .children("Welcome"),
        h.p
          .class("mt-[12px] mb-0 text-[14px] leading-[1.5] text-[#50575e]")
          .children(
            "Welcome to the five-minute Fumi CMS installation! Fill in the details below to launch your site — compatible with WordPress® 7.1.5 Block Themes & REST API."
          ),

        model.error && WpNotice(h, { tone: "error", children: model.error }),

        h.h2
          .class("mt-[24px] mb-[12px] text-[18px] font-normal leading-[1.3] text-[#1d2327]")
          .children("Information needed"),
        h.form
          .on("submit", InstallMessage.SubmittedInstall(), { preventDefault: "always" })
          .class("space-y-[16px]")
          .children(
            h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-[160px_1fr] sm:items-center").children(
              WpFieldLabel(h, { htmlFor: "weblog_title", class: "mb-0 text-[14px] font-semibold" }).children(
                "Site Title"
              ),
              WpInput(h, {
                id: "weblog_title",
                name: "weblog_title",
                type: "text",
                required: true,
                size: "full",
                value: model.siteTitle,
                onUpdate: ({ value }) => InstallMessage.UpdatedSiteTitle({ value })
              })
            ),

            h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-[160px_1fr] sm:items-start").children(
              WpFieldLabel(h, { htmlFor: "user_login", class: "mb-0 pt-[6px] text-[14px] font-semibold" }).children(
                "Username"
              ),
              h.div.children(
                WpInput(h, {
                  id: "user_login",
                  name: "user_name",
                  type: "text",
                  required: true,
                  autocomplete: "username",
                  size: "full",
                  value: model.username,
                  onUpdate: ({ value }) => InstallMessage.UpdatedUsername({ value })
                }),
                WpDescription(h).children(
                  "Usernames can have only alphanumeric characters, spaces, underscores, hyphens, periods, and the @ symbol."
                )
              )
            ),

            h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-[160px_1fr] sm:items-start").children(
              WpFieldLabel(h, { htmlFor: "pass1", class: "mb-0 pt-[6px] text-[14px] font-semibold" }).children(
                "Password"
              ),
              h.div.children(
                h.div.class("flex items-center gap-[8px]").children(
                  WpInput(h, {
                    id: "pass1",
                    name: "admin_password",
                    type: model.showPassword ? "text" : "password",
                    required: true,
                    autocomplete: "new-password",
                    placeholder: "Enter a strong password",
                    size: "full",
                    value: model.password,
                    onUpdate: ({ value }) => InstallMessage.UpdatedPassword({ value })
                  }),
                  WpButton(h, {
                    variant: "secondary",
                    ariaLabel: model.showPassword ? "Hide password" : "Show password",
                    onPress: InstallMessage.ToggledShowPassword()
                  }).children(Icon(h, model.showPassword ? EyeOff : Eye, { class: "h-4 w-4" }))
                ),
                h.div
                  .attr("style", `background-color:${strength.bg};color:${strength.color}`)
                  .class("mt-[6px] rounded-[2px] border border-[#c3c4c7] px-[10px] py-[4px] text-center text-[12px] font-semibold")
                  .children(strength.label)
              )
            ),

            h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-[160px_1fr] sm:items-start").children(
              WpFieldLabel(h, { htmlFor: "admin_email", class: "mb-0 pt-[6px] text-[14px] font-semibold" }).children(
                "Your Email"
              ),
              h.div.children(
                WpInput(h, {
                  id: "admin_email",
                  name: "admin_email",
                  type: "email",
                  required: true,
                  size: "full",
                  value: model.email,
                  onUpdate: ({ value }) => InstallMessage.UpdatedEmail({ value })
                }),
                WpDescription(h).children("Double-check your email address before continuing.")
              )
            ),

            h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-[160px_1fr] sm:items-start").children(
              h.span.class("pt-[2px] text-[14px] font-semibold text-[#1d2327]").children("Search engine visibility"),
              WpCheckbox(h, {
                id: "blog_public",
                checked: model.discourageSearchEngines,
                alignTop: true,
                label: "Discourage search engines from indexing this site",
                onChange: ({ checked }) => InstallMessage.ToggledDiscourage({ checked }),
                class: "text-[#1d2327]"
              })
            ),

            h.div.class("flex items-center justify-end border-t border-[#dcdcde] pt-[16px]").children(
              WpButton(h, {
                type: "submit",
                id: "submit-install",
                variant: "primary",
                size: "lg",
                loading: model.submitting
              }).children(model.submitting ? "Installing Site…" : "Install Site")
            )
          )
      ]
    })
  }
})

export const InstallPage = InstallPageBase.pipe(Component.provide(InstallSiteCommand.layer))

// ===========================================================================
// 2. Classic WordPress Login Screen (`/wp-login.php`)
// ===========================================================================

export const LoginPageProps = Schema.Struct({
  redirectTo: Schema.optional(Schema.String),
  loggedOut: Schema.optional(Schema.Boolean)
})

const LoginModel = Schema.Struct({
  username: Schema.String,
  password: Schema.String,
  remember: Schema.Boolean,
  showPassword: Schema.Boolean,
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String)
})

const LoginMessage = UiSchema.TaggedEnum({
  UpdatedUsername: { value: Schema.String },
  UpdatedPassword: { value: Schema.String },
  ToggledRemember: { checked: Schema.Boolean },
  ToggledShowPassword: {},
  SubmittedLogin: {},
  SucceededLogin: { user: WpUserMeSchema, restNonce: Schema.String },
  FailedLogin: { message: Schema.String }
})

class LoginCommand extends Command.Service<LoginCommand>()("auth/Login", {
  args: {
    username: Schema.String,
    password: Schema.String,
    remember: Schema.Boolean
  },
  success: LoginMessage,
  mode: "switch",
  invalidates: () => [StatusTag, PostsTag, CommentsTag]
}) {
  static readonly layer = this.toLayer((args) =>
    wpApi.login(args).pipe(
      Effect.match({
        onSuccess: (res) =>
          LoginMessage.SucceededLogin({ user: res.user, restNonce: res.restNonce }),
        onFailure: (err) => LoginMessage.FailedLogin({ message: err.message })
      })
    )
  )
}

const LoginPageBase = Html.component({
  name: "LoginPage",
  props: LoginPageProps,
  model: LoginModel,
  message: LoginMessage,
  reads: { session: SessionProvider }
}).make({
  init: () => ({
    username: "",
    password: "",
    remember: true,
    showPassword: false,
    submitting: false,
    error: null
  }),
  update: {
    UpdatedUsername: ($, { value }) => $.evolve({ username: value, error: null }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value, error: null }),
    ToggledRemember: ($, { checked }) => $.evolve({ remember: checked }),
    ToggledShowPassword: ($) => $.evolve({ showPassword: (v) => !v }),
    SubmittedLogin: ($) => {
      if ($.model.submitting) return $.model
      if (!$.model.username.trim() || !$.model.password) {
        return $.evolve({ error: "Error: The username and password fields are required." })
      }
      return $.evolve({ submitting: true, error: null }).run(
        LoginCommand.make({
          username: $.model.username.trim(),
          password: $.model.password,
          remember: $.model.remember
        })
      )
    },
    SucceededLogin: ($, { user, restNonce }) => {
      const target = $.props.redirectTo
      const parsedTarget =
        target && target.startsWith("/wp-admin") ? AdminRoute.parse(target) : Option.none()
      const navCmd = Option.isSome(parsedTarget)
        ? AdminRoute.match(parsedTarget.value, {
              EditList: (r) => AdminNavigation.EditList.replace({ search: r.search }),
              PostNew: (r) => AdminNavigation.PostNew.replace({ search: r.search }),
              PostEdit: (r) => AdminNavigation.PostEdit.replace({ search: r.search }),
              MediaLibrary: (r) => AdminNavigation.MediaLibrary.replace({ search: r.search }),
              Themes: () => AdminNavigation.Themes.replace(),
              Plugins: (r) => AdminNavigation.Plugins.replace({ search: r.search }),
              PluginView: (r) => AdminNavigation.PluginView.replace({ search: r.search }),
              SiteEditor: (r) => AdminNavigation.SiteEditor.replace({ search: r.search }),
              SettingsGeneral: () => AdminNavigation.SettingsGeneral.replace(),
              Login: () => AdminNavigation.DashboardSlash.replace(),
              Install: () => AdminNavigation.DashboardSlash.replace(),
              DashboardSlash: () => AdminNavigation.DashboardSlash.replace(),
              DashboardBare: () => AdminNavigation.DashboardSlash.replace(),
              DashboardIndex: () => AdminNavigation.DashboardSlash.replace(),
              MediaNew: () => AdminNavigation.MediaNew.replace(),
              Taxonomy: (r) => AdminNavigation.Taxonomy.replace({ search: r.search }),
              Comments: (r) => AdminNavigation.Comments.replace({ search: r.search }),
              Users: (r) => AdminNavigation.Users.replace({ search: r.search }),
              UserNew: () => AdminNavigation.UserNew.replace(),
              Profile: () => AdminNavigation.Profile.replace(),
              Tools: () => AdminNavigation.Tools.replace(),
              ToolsImport: () => AdminNavigation.ToolsImport.replace(),
              ToolsExport: () => AdminNavigation.ToolsExport.replace(),
              SiteHealth: () => AdminNavigation.SiteHealth.replace(),
              DesignSystem: () => AdminNavigation.DesignSystem.replace(),
              AcfStudio: (r) => AdminNavigation.AcfStudio.replace({ search: r.search }),
              PlatformHub: (r) => AdminNavigation.PlatformHub.replace({ search: r.search }),
              SettingsWriting: () => AdminNavigation.SettingsWriting.replace(),
              SettingsReading: () => AdminNavigation.SettingsReading.replace(),
              SettingsDiscussion: () => AdminNavigation.SettingsDiscussion.replace(),
              SettingsMedia: () => AdminNavigation.SettingsMedia.replace(),
              SettingsPermalink: () => AdminNavigation.SettingsPermalink.replace(),
              NotFound: () => AdminNavigation.DashboardSlash.replace()
            })
          : AdminNavigation.DashboardSlash.replace()

      return $.evolve({ submitting: false })
        .send(SessionProvider, SessionMessage.AppliedAuthSuccess({ user, restNonce }))
        .run(navCmd.pipe(Command.asNoop))
    },
    FailedLogin: ($, { message }) => $.evolve({ submitting: false, error: message })
  },
  view: (h, model) => {
    const siteTitle = h.reads.session.status?.siteTitle || "Spooky"
    return WpAuthCard(h, {
      variant: "login",
      id: "login",
      framed: false,
      notices: [
        h.props.loggedOut &&
          WpNotice(h, {
            tone: "success",
            class: "mb-[16px] mt-0",
            children: h.div.class("flex items-center gap-[8px]").children(
              Icon(h, CheckCircle2, { class: "h-4 w-4 shrink-0 text-[#00a32a]" }),
              h.span("You are now logged out.")
            )
          }),
        model.error &&
          WpNotice(h, {
            tone: "error",
            class: "mb-[16px] mt-0",
            children: model.error
          })
      ],
      backToSite: { label: `Go to ${siteTitle}`, href: "/" },
      children: h.form
        .attr("id", "loginform")
        .on("submit", LoginMessage.SubmittedLogin(), { preventDefault: "always" })
        .class(
          "mt-[20px] border border-[#c3c4c7] bg-white px-[24px] pt-[26px] pb-[34px] shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
        )
        .children(
          h.div.children(
            WpFieldLabel(h, { htmlFor: "user_login", variant: "login" }).children(
              "Username or Email Address"
            ),
            WpInput(h, {
              id: "user_login",
              name: "log",
              type: "text",
              autocomplete: "username",
              required: true,
              size: "login",
              value: model.username,
              onUpdate: ({ value }) => LoginMessage.UpdatedUsername({ value }),
              class: "mb-[16px]"
            })
          ),

          h.div.children(
            WpFieldLabel(h, { htmlFor: "user_pass", variant: "login" }).children("Password"),
            h.div.class("relative mb-[16px]").children(
              WpInput(h, {
                id: "user_pass",
                name: "pwd",
                type: model.showPassword ? "text" : "password",
                autocomplete: "current-password",
                required: true,
                size: "login",
                value: model.password,
                onUpdate: ({ value }) => LoginMessage.UpdatedPassword({ value }),
                class: "pr-[36px]"
              }),
              WpButton(h, {
                variant: "icon",
                ariaLabel: model.showPassword ? "Hide password" : "Show password",
                onPress: LoginMessage.ToggledShowPassword(),
                class:
                  "absolute top-1/2 right-[8px] -translate-y-1/2 p-[4px] text-[#2271b1] hover:bg-transparent hover:text-[#135e96]"
              }).children(Icon(h, model.showPassword ? EyeOff : Eye, { class: "h-4 w-4" }))
            )
          ),

          h.div.class("flex items-center justify-between pt-[4px]").children(
            WpCheckbox(h, {
              id: "rememberme",
              checked: model.remember,
              label: "Remember Me",
              onChange: ({ checked }) => LoginMessage.ToggledRemember({ checked }),
              class: "gap-[6px] text-[12px]"
            }),
            WpButton(h, {
              type: "submit",
              id: "wp-submit",
              variant: "primary",
              loading: model.submitting,
              class: "px-[14px]"
            }).children("Log In")
          )
        )
    })
  }
})

export const LoginPage = LoginPageBase.pipe(Component.provide(LoginCommand.layer))

export const AuthPagesLive = Layer.mergeAll(InstallSiteCommand.layer, LoginCommand.layer)
