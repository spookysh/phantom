import { Command, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { setRestNonce, wpApi } from "~/lib/wp-api"
import {
  type SiteStatus,
  SiteStatusSchema,
  type WpUserMe,
  WpUserMeSchema
} from "~/lib/wp-types"
import { StatusTag } from "~/queries"
import { AdminNavigation } from "~/routes"

export const SessionStateSchema = Schema.Struct({
  loading: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  status: Schema.NullOr(SiteStatusSchema)
})
export type SessionState = typeof SessionStateSchema.Type

export const SessionMessage = UiSchema.TaggedEnum({
  RequestedRefresh: {},
  RequestedSignOut: {},
  AppliedAuthSuccess: {
    user: WpUserMeSchema,
    restNonce: Schema.String,
    siteTitle: Schema.optional(Schema.String)
  },
  ReceivedStatus: { status: SiteStatusSchema },
  FailedStatus: { message: Schema.String },
  CompletedSignOut: {}
})
export type SessionMessage = typeof SessionMessage.Type

export class RefreshSessionCommand extends Command.Service<RefreshSessionCommand>()(
  "session/RefreshStatus",
  {
    success: SessionMessage,
    mode: "switch"
  }
) {
  static readonly layer = this.toLayer(() =>
    wpApi.getStatus().pipe(
      Effect.match({
        onSuccess: (status) => SessionMessage.ReceivedStatus({ status }),
        onFailure: (err) => SessionMessage.FailedStatus({ message: err.message })
      })
    )
  )
}

export class SignOutCommand extends Command.Service<SignOutCommand>()("session/SignOut", {
  success: SessionMessage,
  mode: "queue",
  invalidates: () => [StatusTag]
}) {
  static readonly layer = this.toLayer(() =>
    wpApi.logout().pipe(
      Effect.match({
        onSuccess: () => SessionMessage.CompletedSignOut(),
        onFailure: () => SessionMessage.CompletedSignOut()
      })
    )
  )
}

const initialSessionState: SessionState = {
  loading: true,
  error: null,
  status: null
}

function buildUpdatedStatus(
  prev: SiteStatus | null,
  user: WpUserMe,
  restNonce: string,
  siteTitle?: string
): SiteStatus {
  setRestNonce(restNonce)
  return {
    installed: true,
    siteTitle: siteTitle ?? prev?.siteTitle ?? "Spooky",
    siteUrl: prev?.siteUrl ?? "",
    activeTheme: prev?.activeTheme ?? "twentytwentyfive",
    authenticated: true,
    user,
    restNonce,
    counts: prev?.counts ?? {
      posts: 1,
      pages: 1,
      comments: 1,
      pendingComments: 0,
      media: 0,
      categories: 1,
      tags: 0,
      users: 1
    }
  }
}

export const SessionProvider = Html.component({
  name: "SessionProvider",
  props: Schema.Struct({
    autoRefresh: Schema.optional(Schema.Boolean)
  }),
  model: SessionStateSchema,
  message: SessionMessage,
  shares: {
    value: ({ model }) => model,
    schema: SessionStateSchema,
    receives: ["RequestedRefresh", "RequestedSignOut", "AppliedAuthSuccess"]
  },
  restore: false
}).make({
  init: ($) =>
    $.props.autoRefresh === false
      ? initialSessionState
      : $.set(initialSessionState).run(RefreshSessionCommand.make()),
  update: {
    RequestedRefresh: ($) => $.run(RefreshSessionCommand.make()),
    RequestedSignOut: ($) =>
      $.evolve({
        status: $.model.status
          ? { ...$.model.status, authenticated: false, user: null, restNonce: null }
          : null
      }).run(SignOutCommand.make()),
    AppliedAuthSuccess: ($, { user, restNonce, siteTitle }) =>
      $.evolve({
        loading: false,
        error: null,
        status: buildUpdatedStatus($.model.status, user, restNonce, siteTitle)
      }).run(RefreshSessionCommand.make()),
    ReceivedStatus: ($, { status }) =>
      $.evolve({ loading: false, error: null, status }),
    FailedStatus: ($, { message }) =>
      $.evolve({ loading: false, error: message }),
    CompletedSignOut: ($) =>
      $.evolve({
        loading: false,
        status: $.model.status
          ? { ...$.model.status, authenticated: false, user: null, restNonce: null }
          : null
      }).run(
        AdminNavigation.Login.replace({ search: { loggedout: "true" } }).pipe(Command.asNoop)
      )
  }
})

export const SessionProviderLive = Layer.mergeAll(
  RefreshSessionCommand.layer,
  SignOutCommand.layer
)
