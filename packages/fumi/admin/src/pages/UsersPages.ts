import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { Copy, KeyRound, Plus, Trash2 } from "lucide"
import { isSubscriberRole, storagePortLabel } from "#lib/shard-helpers"
import { wpApi } from "#lib/wp-api"
import { WpButton } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpInput, WpSelect, WpTextarea } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpSubsubsub,
  wpListTableClasses
} from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import {
  ApplicationPasswordsQuery,
  AppPasswordsTag,
  CurrentUserQuery,
  StatusTag,
  UsersListQuery,
  UsersTag
} from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

// ===========================================================================
// 1. All Users (`/wp-admin/users.php`)
// ===========================================================================

const UsersListModel = Schema.Struct({
  search: Schema.String,
  roleFilter: Schema.String
})

const UsersListMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  UpdatedRoleFilter: { value: Schema.String },
  DeletedUser: { id: Schema.Number },
  SucceededDelete: {},
  FailedDelete: { message: Schema.String },
  ClickedAddNew: {}
})

class DeleteUserCommand extends Command.Service<DeleteUserCommand>()("users/Delete", {
  args: { id: Schema.Number },
  success: UsersListMessage,
  mode: "queue",
  invalidates: () => [UsersTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.deleteUser(id).pipe(
      Effect.match({
        onSuccess: () => UsersListMessage.SucceededDelete(),
        onFailure: (err) => UsersListMessage.FailedDelete({ message: err.message })
      })
    )
  )
}

const UsersListPageBase = Html.component({
  name: "UsersListPage",
  props: Schema.Struct({}),
  model: UsersListModel,
  message: UsersListMessage,
  reads: { session: SessionProvider },
  queries: {
    users: {
      query: UsersListQuery,
      args: ({ model }) => ({
        ...(model.search.trim() ? { search: model.search.trim() } : {}),
        ...(model.roleFilter ? { roles: model.roleFilter } : {})
      })
    }
  }
}).make({
  init: () => ({ search: "", roleFilter: "" }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    UpdatedRoleFilter: ($, { value }) => $.evolve({ roleFilter: value }),
    DeletedUser: ($, { id }) => $.run(DeleteUserCommand.make({ id })),
    SucceededDelete: ($) =>
      $.send(SessionProvider, SessionMessage.RequestedRefresh()).send(
        ToastProvider,
        toastSuccess("User deleted.")
      ),
    FailedDelete: ($, { message }) => $.send(ToastProvider, toastError(message)),
    ClickedAddNew: ($) => $.run(AdminNavigation.UserNew.push().pipe(Command.asNoop))
  },
  view: (h, model) => {
    const users = h.queries.users._tag === "Success" ? h.queries.users.value : []
    const currentId = h.reads.session.status?.user?.id
    const roleTabs = [
      { value: "", label: "All" },
      { value: "administrator", label: "Administrator" },
      { value: "editor", label: "Editor" },
      { value: "author", label: "Author" },
      { value: "subscriber", label: "Subscriber" }
    ] as const

    return WpAdminShell(h, {
      key: "shell-users",
      props: { activeSection: "users", activePath: "users:all" },
      slots: {
        main: h.div.class("max-w-[1200px]").children(
          WpPageHeader(h, {
            title: "Users",
            action: {
              label: "Add New User",
              href: AdminRoute.UserNew.href(),
              id: "add-new-user-link",
              icon: Plus,
              onClick: UsersListMessage.ClickedAddNew()
            }
          }),
          h.div.class("mt-[6px] mb-[8px] flex flex-wrap items-center justify-between gap-[10px]").children(
            WpSubsubsub(h, {
              items: roleTabs.map((tab) => ({
                key: tab.value || "all",
                label: tab.label,
                active: model.roleFilter === tab.value,
                dataAttr: ["data-role-tab", tab.value || "all"] as const,
                onClick: UsersListMessage.UpdatedRoleFilter({ value: tab.value })
              }))
            }),
            WpSearchBox(h, {
              value: model.search,
              placeholder: "Search users…",
              onInput: ({ value }) => UsersListMessage.UpdatedSearch({ value })
            })
          ),
          WpListTable(h, {
            columns: [
              { key: "username", label: "Username" },
              { key: "name", label: "Name" },
              { key: "email", label: "Email" },
              { key: "role", label: "Role", widthClass: "w-[144px]" },
              { key: "store", label: "Storage Port / ID", widthClass: "w-[200px]" }
            ],
            empty: users.length === 0,
            emptyMessage: "No users found.",
            rows: users.map((u) => {
              const isSubPort = isSubscriberRole(u.roles)
              const portLabel = storagePortLabel(u.roles)
              return h.tr
                .key(String(u.id))
                .attr("data-user-id", String(u.id))
                .class(wpListTableClasses.tr)
                .children(
                  h.td.class(wpListTableClasses.td).children(
                    h.div.class("font-semibold text-[#1d2327]").children(u.username || u.slug || u.name),
                    u.id !== currentId &&
                      WpRowActions(h, {
                        items: [
                          {
                            key: "delete",
                            label: "Delete",
                            tone: "danger",
                            onClick: UsersListMessage.DeletedUser({ id: u.id })
                          }
                        ]
                      })
                  ),
                  h.td.class(wpListTableClasses.td).children(u.name),
                  h.td.class(wpListTableClasses.td).children(u.email || "—"),
                  h.td
                    .class(`${wpListTableClasses.td} capitalize`)
                    .children((u.roles ?? ["subscriber"]).join(", ")),
                  h.td.class(wpListTableClasses.td).children(
                    h.div.class("inline-flex items-center gap-[6px]").children(
                      WpBadge(h, {
                        tone: isSubPort ? "shard" : "default",
                        mono: true,
                        class: "font-medium"
                      }).children(portLabel),
                      h.span
                        .class("font-[var(--font-editor-mono)] text-[11.5px] text-[#646970]")
                        .children(`#${u.id}`)
                    )
                  )
                )
            })
          })
        )
      }
    })
  }
})

export const UsersListPage = UsersListPageBase.pipe(Component.provide(DeleteUserCommand.layer))

// ===========================================================================
// 2. Add New User (`/wp-admin/user-new.php`)
// ===========================================================================

const UserNewModel = Schema.Struct({
  username: Schema.String,
  email: Schema.String,
  firstName: Schema.String,
  lastName: Schema.String,
  url: Schema.String,
  password: Schema.String,
  role: Schema.String,
  submitting: Schema.Boolean
})

const UserNewMessage = UiSchema.TaggedEnum({
  UpdatedUsername: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  UpdatedFirstName: { value: Schema.String },
  UpdatedLastName: { value: Schema.String },
  UpdatedUrl: { value: Schema.String },
  UpdatedPassword: { value: Schema.String },
  UpdatedRole: { value: Schema.String },
  Submitted: {},
  Succeeded: { username: Schema.String },
  Failed: { message: Schema.String }
})

class CreateUserCommand extends Command.Service<CreateUserCommand>()("users/Create", {
  args: {
    username: Schema.String,
    email: Schema.String,
    first_name: Schema.String,
    last_name: Schema.String,
    url: Schema.String,
    password: Schema.String,
    role: Schema.String
  },
  success: UserNewMessage,
  mode: "queue",
  invalidates: () => [UsersTag, StatusTag]
}) {
  static readonly layer = this.toLayer((args) =>
    wpApi
      .createUser({
        username: args.username.trim(),
        email: args.email.trim(),
        password: args.password,
        first_name: args.first_name.trim(),
        last_name: args.last_name.trim(),
        url: args.url.trim(),
        roles: [args.role]
      })
      .pipe(
        Effect.match({
          onSuccess: () => UserNewMessage.Succeeded({ username: args.username.trim() }),
          onFailure: (err) => UserNewMessage.Failed({ message: err.message })
        })
      )
  )
}

const UserNewPageBase = Html.component({
  name: "UserNewPage",
  props: Schema.Struct({}),
  model: UserNewModel,
  message: UserNewMessage
}).make({
  init: () => ({
    username: "",
    email: "",
    firstName: "",
    lastName: "",
    url: "",
    password: "",
    role: "editor",
    submitting: false
  }),
  update: {
    UpdatedUsername: ($, { value }) => $.evolve({ username: value }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value }),
    UpdatedFirstName: ($, { value }) => $.evolve({ firstName: value }),
    UpdatedLastName: ($, { value }) => $.evolve({ lastName: value }),
    UpdatedUrl: ($, { value }) => $.evolve({ url: value }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value }),
    UpdatedRole: ($, { value }) => $.evolve({ role: value }),
    Submitted: ($) => {
      if (!$.model.username.trim() || !$.model.email.trim() || !$.model.password) {
        return $.send(ToastProvider, toastError("Username, email, and password are required."))
      }
      return $.evolve({ submitting: true }).run(
        CreateUserCommand.make({
          username: $.model.username,
          email: $.model.email,
          first_name: $.model.firstName,
          last_name: $.model.lastName,
          url: $.model.url,
          password: $.model.password,
          role: $.model.role
        })
      )
    },
    Succeeded: ($, { username }) =>
      $.evolve({ submitting: false })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(`User "${username}" created.`))
        .run(AdminNavigation.Users.push({ search: {} }).pipe(Command.asNoop)),
    Failed: ($, { message }) =>
      $.evolve({ submitting: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) =>
    WpAdminShell(h, {
      key: "shell-user-new",
      props: { activeSection: "users", activePath: "users:new" },
      slots: {
        main: h.div.class("max-w-[820px]").children(
          WpPageHeader(h, { title: "Add New User" }),
          h.form
            .on("submit", UserNewMessage.Submitted(), { preventDefault: "always" })
            .children(
              WpFormTable(h, {
                rows: [
                  ...[
                    { id: "user_login", label: "Username (required)", val: model.username, type: "text", req: true, msg: (v: string) => UserNewMessage.UpdatedUsername({ value: v }) },
                    { id: "email", label: "Email (required)", val: model.email, type: "email", req: true, msg: (v: string) => UserNewMessage.UpdatedEmail({ value: v }) },
                    { id: "first_name", label: "First Name", val: model.firstName, type: "text", req: false, msg: (v: string) => UserNewMessage.UpdatedFirstName({ value: v }) },
                    { id: "last_name", label: "Last Name", val: model.lastName, type: "text", req: false, msg: (v: string) => UserNewMessage.UpdatedLastName({ value: v }) },
                    { id: "url", label: "Website", val: model.url, type: "url", req: false, msg: (v: string) => UserNewMessage.UpdatedUrl({ value: v }) },
                    { id: "pass1", label: "Password (required)", val: model.password, type: "password", req: true, msg: (v: string) => UserNewMessage.UpdatedPassword({ value: v }) }
                  ].map((f) =>
                    WpFormRow(h, {
                      key: f.id,
                      label: f.label,
                      htmlFor: f.id,
                      control: WpInput(h, {
                        id: f.id,
                        type: f.type,
                        required: f.req,
                        size: "regular",
                        value: f.val,
                        onUpdate: ({ value }) => f.msg(value)
                      })
                    })
                  ),
                  WpFormRow(h, {
                    key: "role",
                    label: "Role",
                    htmlFor: "role",
                    control: WpSelect(h, {
                      id: "role",
                      value: model.role,
                      onChange: ({ value }) => UserNewMessage.UpdatedRole({ value }),
                      class: "w-[220px]",
                      options: [
                        { value: "subscriber", label: "Subscriber" },
                        { value: "contributor", label: "Contributor" },
                        { value: "author", label: "Author" },
                        { value: "editor", label: "Editor" },
                        { value: "administrator", label: "Administrator" }
                      ]
                    })
                  })
                ]
              }),
              WpSubmitRow(h).children(
                WpButton(h, {
                  type: "submit",
                  id: "createusersub",
                  variant: "primary",
                  loading: model.submitting
                }).children(model.submitting ? "Creating…" : "Add New User")
              )
            )
        )
      }
    })
})

export const UserNewPage = UserNewPageBase.pipe(Component.provide(CreateUserCommand.layer))

// ===========================================================================
// 3. Profile & Application Passwords (`/wp-admin/profile.php`)
// ===========================================================================

const ProfileModel = Schema.Struct({
  hydrated: Schema.Boolean,
  displayName: Schema.String,
  firstName: Schema.String,
  lastName: Schema.String,
  email: Schema.String,
  url: Schema.String,
  bio: Schema.String,
  newPassword: Schema.String,
  savingProfile: Schema.Boolean,
  newAppName: Schema.String,
  creatingAppPass: Schema.Boolean,
  revealedPassword: Schema.NullOr(Schema.Struct({ name: Schema.String, password: Schema.String }))
})

const ProfileMessage = UiSchema.TaggedEnum({
  UpdatedDisplayName: { value: Schema.String },
  UpdatedFirstName: { value: Schema.String },
  UpdatedLastName: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  UpdatedUrl: { value: Schema.String },
  UpdatedBio: { value: Schema.String },
  UpdatedNewPassword: { value: Schema.String },
  SubmittedProfile: {},
  SavedProfile: {},
  UpdatedNewAppName: { value: Schema.String },
  SubmittedAppPassword: {},
  CreatedAppPassword: { name: Schema.String, password: Schema.String },
  RevokedAppPassword: { uuid: Schema.String },
  SucceededRevoke: {},
  CopiedAppPassword: { password: Schema.String },
  FailedAction: { message: Schema.String }
})

class SaveProfileCommand extends Command.Service<SaveProfileCommand>()("profile/Save", {
  args: {
    name: Schema.String,
    first_name: Schema.String,
    last_name: Schema.String,
    email: Schema.String,
    url: Schema.String,
    description: Schema.String,
    password: Schema.String
  },
  success: ProfileMessage,
  mode: "queue",
  invalidates: () => [UsersTag, StatusTag]
}) {
  static readonly layer = this.toLayer((args) =>
    wpApi
      .updateMe({
        name: args.name,
        first_name: args.first_name,
        last_name: args.last_name,
        email: args.email,
        url: args.url,
        description: args.description,
        ...(args.password ? { password: args.password } : {})
      })
      .pipe(
        Effect.match({
          onSuccess: () => ProfileMessage.SavedProfile(),
          onFailure: (err) => ProfileMessage.FailedAction({ message: err.message })
        })
      )
  )
}

class CreateAppPasswordCommand extends Command.Service<CreateAppPasswordCommand>()(
  "profile/CreateAppPassword",
  {
    args: { name: Schema.String },
    success: ProfileMessage,
    mode: "queue",
    invalidates: () => [AppPasswordsTag]
  }
) {
  static readonly layer = this.toLayer(({ name }) =>
    wpApi.createApplicationPassword(name.trim()).pipe(
      Effect.match({
        onSuccess: (created) =>
          ProfileMessage.CreatedAppPassword({
            name: created.name,
            password: created.password || ""
          }),
        onFailure: (err) => ProfileMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class RevokeAppPasswordCommand extends Command.Service<RevokeAppPasswordCommand>()(
  "profile/RevokeAppPassword",
  {
    args: { uuid: Schema.String },
    success: ProfileMessage,
    mode: "queue",
    invalidates: () => [AppPasswordsTag]
  }
) {
  static readonly layer = this.toLayer(({ uuid }) =>
    wpApi.revokeApplicationPassword(uuid).pipe(
      Effect.match({
        onSuccess: () => ProfileMessage.SucceededRevoke(),
        onFailure: (err) => ProfileMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class CopySecretCommand extends Command.Service<CopySecretCommand>()("profile/CopySecret", {
  args: { text: Schema.String }
}) {
  static readonly layer = this.toLayer(({ text }) =>
    Effect.sync(() => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(text)
      }
    })
  )
}

const ProfilePageBase = Html.component({
  name: "ProfilePage",
  props: Schema.Struct({}),
  model: ProfileModel,
  message: ProfileMessage,
  reads: { session: SessionProvider },
  queries: {
    me: {
      query: CurrentUserQuery,
      args: () => ({})
    },
    appPasswords: {
      query: ApplicationPasswordsQuery,
      args: () => ({})
    }
  }
}).make({
  init: () => ({
    hydrated: false,
    displayName: "",
    firstName: "",
    lastName: "",
    email: "",
    url: "",
    bio: "",
    newPassword: "",
    savingProfile: false,
    newAppName: "",
    creatingAppPass: false,
    revealedPassword: null
  }),
  update: {
    UpdatedDisplayName: ($, { value }) => $.evolve({ displayName: value }),
    UpdatedFirstName: ($, { value }) => $.evolve({ firstName: value }),
    UpdatedLastName: ($, { value }) => $.evolve({ lastName: value }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value }),
    UpdatedUrl: ($, { value }) => $.evolve({ url: value }),
    UpdatedBio: ($, { value }) => $.evolve({ bio: value }),
    UpdatedNewPassword: ($, { value }) => $.evolve({ newPassword: value }),
    SubmittedProfile: ($) => {
      if ($.model.savingProfile) return $.model
      return $.evolve({ savingProfile: true }).run(
        SaveProfileCommand.make({
          name: $.model.displayName,
          first_name: $.model.firstName,
          last_name: $.model.lastName,
          email: $.model.email,
          url: $.model.url,
          description: $.model.bio,
          password: $.model.newPassword
        })
      )
    },
    SavedProfile: ($) =>
      $.evolve({ savingProfile: false, newPassword: "" })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess("Profile updated.")),
    UpdatedNewAppName: ($, { value }) => $.evolve({ newAppName: value }),
    SubmittedAppPassword: ($) => {
      if (!$.model.newAppName.trim() || $.model.creatingAppPass) {
        return $.send(ToastProvider, toastError("Enter a name for the new application password."))
      }
      return $.evolve({ creatingAppPass: true }).run(
        CreateAppPasswordCommand.make({ name: $.model.newAppName })
      )
    },
    CreatedAppPassword: ($, { name, password }) =>
      $.evolve({
        creatingAppPass: false,
        newAppName: "",
        revealedPassword: { name, password }
      }).send(ToastProvider, toastSuccess(`Application password "${name}" generated.`)),
    RevokedAppPassword: ($, { uuid }) => $.run(RevokeAppPasswordCommand.make({ uuid })),
    SucceededRevoke: ($) => $.send(ToastProvider, toastSuccess("Application password revoked.")),
    CopiedAppPassword: ($, { password }) =>
      $.run(CopySecretCommand.make({ text: password }).pipe(Command.asNoop)).send(
        ToastProvider,
        toastSuccess("Application password copied.")
      ),
    FailedAction: ($, { message }) =>
      $.evolve({ savingProfile: false, creatingAppPass: false }).send(
        ToastProvider,
        toastError(message)
      )
  },
  view: (h, model) => {
    const me = h.queries.me._tag === "Success" ? h.queries.me.value : h.reads.session.status?.user
    const appPasswords =
      h.queries.appPasswords._tag === "Success" ? h.queries.appPasswords.value : []

    return WpAdminShell(h, {
      key: "shell-profile",
      props: { activeSection: "users", activePath: "users:profile" },
      slots: {
        main: h.div.class("max-w-[860px] space-y-[24px]").children(
          WpPageHeader(h, { title: "Profile" }),

          h.form
            .on("submit", ProfileMessage.SubmittedProfile(), { preventDefault: "always" })
            .children(
              h.h2.class("mt-[12px] mb-0 text-[18px] font-normal text-[#1d2327]").children("Name & Contact"),
              WpFormTable(h, {
                rows: [
                  WpFormRow(h, {
                    key: "username",
                    label: "Username",
                    control: WpInput(h, {
                      type: "text",
                      size: "regular",
                      disabled: true,
                      value: me?.username || me?.slug || ""
                    })
                  }),
                  ...[
                    { label: "Display Name", val: model.displayName, type: "text", msg: (v: string) => ProfileMessage.UpdatedDisplayName({ value: v }) },
                    { label: "First Name", val: model.firstName, type: "text", msg: (v: string) => ProfileMessage.UpdatedFirstName({ value: v }) },
                    { label: "Last Name", val: model.lastName, type: "text", msg: (v: string) => ProfileMessage.UpdatedLastName({ value: v }) },
                    { label: "Email", val: model.email, type: "email", msg: (v: string) => ProfileMessage.UpdatedEmail({ value: v }) },
                    { label: "Website", val: model.url, type: "url", msg: (v: string) => ProfileMessage.UpdatedUrl({ value: v }) }
                  ].map((f) =>
                    WpFormRow(h, {
                      key: f.label,
                      label: f.label,
                      control: WpInput(h, {
                        type: f.type,
                        size: "regular",
                        value: f.val,
                        onUpdate: ({ value }) => f.msg(value)
                      })
                    })
                  ),
                  WpFormRow(h, {
                    key: "bio",
                    label: "Biographical Info",
                    control: WpTextarea(h, {
                      rows: 3,
                      value: model.bio || me?.description || "",
                      onInput: ({ value }) => ProfileMessage.UpdatedBio({ value }),
                      class: "max-w-[25em]"
                    })
                  }),
                  WpFormRow(h, {
                    key: "new-password",
                    label: "New Password",
                    control: WpInput(h, {
                      type: "password",
                      size: "regular",
                      placeholder: "Leave blank to keep current password",
                      value: model.newPassword,
                      onUpdate: ({ value }) => ProfileMessage.UpdatedNewPassword({ value })
                    })
                  })
                ]
              }),
              WpSubmitRow(h, { class: "pt-[16px]" }).children(
                WpButton(h, {
                  type: "submit",
                  variant: "primary",
                  loading: model.savingProfile
                }).children(model.savingProfile ? "Updating…" : "Update Profile")
              )
            ),

          // Application Passwords Section
          h.section.class("space-y-[14px] border-t border-[#c3c4c7] pt-[20px]").children(
            h.div.class("flex items-center gap-[8px]").children(
              Icon(h, KeyRound, { class: "h-4.5 w-4.5 text-[#2271b1]" }),
              h.h2.class("m-0 text-[18px] font-normal text-[#1d2327]").children("Application Passwords")
            ),
            h.p.class("m-0 text-[13px] text-[#50575e]").children(
              "Application passwords allow authentication via the REST API (HTTP Basic Auth) without using your main login password."
            ),

            h.div.class("flex flex-wrap items-center gap-[8px]").children(
              WpInput(h, {
                type: "text",
                size: "regular",
                placeholder: "New Application Password Name (e.g. CLI Sync)",
                value: model.newAppName,
                onUpdate: ({ value }) => ProfileMessage.UpdatedNewAppName({ value })
              }),
              WpButton(h, {
                variant: "secondary",
                loading: model.creatingAppPass,
                onPress: ProfileMessage.SubmittedAppPassword()
              }).children("Add New Application Password")
            ),

            model.revealedPassword &&
              WpNotice(h, {
                tone: "success",
                children: h.div.class("space-y-[8px]").children(
                  h.div.class("text-[13px] font-semibold text-[#005c12]").children(
                    `Your new password for "${model.revealedPassword.name}" is:`
                  ),
                  h.div.class("flex items-center gap-[8px]").children(
                    h.code
                      .class(
                        "rounded-[2px] border border-[#c3c4c7] bg-[#f6f7f7] px-[12px] py-[6px] font-[var(--font-editor-mono)] text-[14px] font-semibold text-[#1d2327]"
                      )
                      .children(model.revealedPassword.password),
                    WpButton(h, {
                      variant: "secondary",
                      onPress: ProfileMessage.CopiedAppPassword({
                        password: model.revealedPassword.password
                      })
                    }).children(Icon(h, Copy, { class: "h-3.5 w-3.5" }), h.span("Copy"))
                  ),
                  h.div.class("text-[12px] text-[#50575e]").children(
                    "Be sure to save this in a safe location. You will not be able to retrieve it again."
                  )
                )
              }),

            WpListTable(h, {
              showFooter: false,
              columns: [
                { key: "name", label: "Name" },
                { key: "created", label: "Created", widthClass: "w-[160px]" },
                { key: "revoke", label: "Revoke", widthClass: "w-[112px]" }
              ],
              empty: appPasswords.length === 0,
              emptyMessage: "No application passwords created yet.",
              rows: appPasswords.map((ap) =>
                h.tr.key(ap.uuid).class(wpListTableClasses.tr).children(
                  h.td.class(`${wpListTableClasses.td} font-medium text-[#1d2327]`).children(ap.name),
                  h.td.class(wpListTableClasses.td).children(ap.created ? ap.created.slice(0, 10) : "—"),
                  h.td.class(wpListTableClasses.td).children(
                    WpButton(h, {
                      variant: "link",
                      onPress: ProfileMessage.RevokedAppPassword({ uuid: ap.uuid }),
                      class: "gap-[4px] text-[#d63638] hover:text-[#b32d2e]"
                    }).children(Icon(h, Trash2, { class: "h-3.5 w-3.5" }), h.span("Revoke"))
                  )
                )
              )
            })
          )
        )
      }
    })
  }
})

export const ProfilePage = ProfilePageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      SaveProfileCommand.layer,
      CreateAppPasswordCommand.layer,
      RevokeAppPasswordCommand.layer,
      CopySecretCommand.layer
    )
  )
)
