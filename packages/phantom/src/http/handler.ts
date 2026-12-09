import { Effect } from "effect"
import { runPhantomMigrations } from "../db/migrations.ts"
import { PhantomHookRegistry } from "../extensions/hooks.ts"
import { ensureOwnerUser, getSiteContext, seedStarterThemes } from "../repo.ts"
import { type PhantomHandlerOptions, type PhantomPorts, normalizeSiteUrl } from "../types.ts"
import { handleActivityPub, isActivityPubRequest } from "./activitypub.ts"
import { handleAdminApi, renderAdminShellHtml } from "./admin.ts"
import { handleContentApi } from "./content.ts"
import { handleFeedOrSeo, isFeedOrSeoPath } from "./feeds.ts"
import { handlePublicFrontend } from "./frontend.ts"
import { handleMembersApi } from "./members.ts"
import { ghostError } from "./utils.ts"

export interface PhantomHandlerExtendedOptions extends PhantomHandlerOptions {
  readonly hooks?: PhantomHookRegistry
}

/**
 * Creates a standard Web Fetch `(req: Request) => Promise<Response>` handler for a Phantom (Ghost 6.80) instance.
 * Runs idempotent migrations and optional owner/theme bootstrap lazily on the first request.
 */
export const createPhantomHandler = (options: PhantomHandlerExtendedOptions): ((req: Request) => Promise<Response>) => {
  const siteUrl = normalizeSiteUrl(options.siteUrl)
  const hooks = options.hooks ?? new PhantomHookRegistry()
  let bootPromise: Promise<void> | null = null

  const runEffect = <A, E>(eff: Effect.Effect<A, E, PhantomPorts>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(options.layer)))

  const ensureBootstrapped = (): Promise<void> => {
    if (!bootPromise) {
      bootPromise = runEffect(
        Effect.gen(function*() {
          yield* runPhantomMigrations({ title: options.title })
          yield* seedStarterThemes()
          if (options.adminEmail && options.adminPassword) {
            yield* ensureOwnerUser({
              email: options.adminEmail,
              password: options.adminPassword,
              name: options.adminName ?? "Owner"
            })
          }
        })
      ).catch((err) => {
        bootPromise = null
        throw err
      })
    }
    return bootPromise
  }

  return async (req: Request): Promise<Response> => {
    try {
      await ensureBootstrapped()
      const url = new URL(req.url)
      const pathname = url.pathname

      if (pathname.startsWith("/ghost/api/admin")) {
        return await runEffect(handleAdminApi(req, url, { siteUrl, jwtSecret: options.jwtSecret }))
      }

      if (pathname.startsWith("/ghost/api/content")) {
        return await runEffect(handleContentApi(req, url, siteUrl))
      }

      if (pathname.startsWith("/members/api")) {
        return await runEffect(
          handleMembersApi(req, url, siteUrl, {
            siteId: options.siteId,
            integritySecret: options.jwtSecret
          })
        )
      }

      if (pathname === "/ghost" || pathname.startsWith("/ghost/")) {
        const site = await runEffect(getSiteContext(siteUrl))
        return renderAdminShellHtml(site.title, siteUrl)
      }

      if (isActivityPubRequest(req, url)) {
        return await runEffect(handleActivityPub(req, url, siteUrl))
      }

      if (isFeedOrSeoPath(pathname)) {
        return await runEffect(handleFeedOrSeo(url, siteUrl))
      }

      return await runEffect(handlePublicFrontend(req, url, siteUrl, hooks))
    } catch (err) {
      return ghostError(
        err instanceof Error ? err.message : "Internal server error",
        500,
        "InternalServerError"
      )
    }
  }
}
