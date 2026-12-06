import { Effect } from "effect"
import { AudiencePort, CommentPort, KvStore, MailPort } from "../ports/index.ts"
import { parseCookies, randomHex } from "../crypto.ts"
import { sanitizeInlineHtml } from "../lexical/index.ts"
import { getSiteContext, listNewsletters, listTiers } from "../repo.ts"
import { escapeHtml, normalizeSiteUrl } from "../types.ts"
import { ghostError, jsonResponse, readJsonBody, trimSlashes } from "./utils.ts"

const MEMBER_COOKIE = "phantom-members-ssr"

const resolveMemberFromRequest = (req: Request) =>
  Effect.gen(function*() {
    const cookies = parseCookies(req.headers.get("cookie"))
    const token = cookies[MEMBER_COOKIE]
    if (!token) return null
    const kv = yield* KvStore
    const memberId = yield* kv.get(`member_session:${token}`)
    if (!memberId) return null
    const audience = yield* AudiencePort
    return yield* audience.getById(memberId)
  })

export const handleMembersApi = (req: Request, url: URL, siteUrl: string) =>
  Effect.gen(function*() {
    const rel = trimSlashes(url.pathname.slice("/members/api".length))
    const segments = rel ? rel.split("/") : []
    const resource = segments[0] ?? ""
    const baseUrl = normalizeSiteUrl(siteUrl)

    if (resource === "site" && req.method === "GET") {
      const [site, tiers, newsletters] = yield* Effect.all([
        getSiteContext(baseUrl),
        listTiers(),
        listNewsletters()
      ])
      return jsonResponse({
        site: {
          title: site.title,
          description: site.description,
          url: site.url,
          accent_color: site.accent_color,
          logo: site.logo,
          icon: site.icon,
          allow_self_signup: true,
          tiers,
          newsletters
        }
      })
    }

    if (resource === "send-magic-link" && req.method === "POST") {
      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
      if (!email || !email.includes("@")) {
        return ghostError("Valid email address is required", 400, "ValidationError")
      }
      const name = typeof body?.name === "string" ? body.name.trim() : null
      const token = randomHex(24)
      const kv = yield* KvStore
      const mail = yield* MailPort
      const site = yield* getSiteContext(baseUrl)
      yield* kv.set(`magic_link:${token}`, JSON.stringify({ email, name }), 900)

      const magicUrl = `${baseUrl}/members/api/session/?token=${encodeURIComponent(token)}`
      const sent = yield* mail.sendTransactional({
        to: email,
        fromName: site.title,
        subject: `Sign in to ${site.title}`,
        html: `<p>Click to sign in to <strong>${escapeHtml(site.title)}</strong>:</p><p><a href="${escapeHtml(magicUrl)}">${escapeHtml(magicUrl)}</a></p>`,
        text: `Sign in to ${site.title}: ${magicUrl}`,
        tags: ["members-magic-link"]
      })
      return jsonResponse({ ok: true, messageId: sent.messageId }, 201)
    }

    if (resource === "session") {
      if (req.method === "GET") {
        const token = url.searchParams.get("token")
        if (token) {
          const kv = yield* KvStore
          const raw = yield* kv.get(`magic_link:${token}`)
          if (!raw) return ghostError("Invalid or expired magic link token", 401, "UnauthorizedError")
          yield* kv.delete(`magic_link:${token}`)
          const parsed = JSON.parse(raw) as { email: string; name?: string | null }
          const audience = yield* AudiencePort
          const member = yield* audience.upsert({
            email: parsed.email,
            name: parsed.name ?? null,
            status: "free"
          })
          const sessionToken = randomHex(24)
          yield* kv.set(`member_session:${sessionToken}`, member.id, 86400 * 30)
          const secureAttr = url.protocol === "https:" ? "; Secure" : ""
          return jsonResponse(
            { member },
            200,
            {
              "set-cookie": `${MEMBER_COOKIE}=${sessionToken}; Path=/; HttpOnly${secureAttr}; SameSite=Lax; Max-Age=${86400 * 30}`
            }
          )
        }
        const member = yield* resolveMemberFromRequest(req)
        if (!member) return new Response(null, { status: 204 })
        return new Response(member.id, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } })
      }
      if (req.method === "DELETE") {
        const cookies = parseCookies(req.headers.get("cookie"))
        const token = cookies[MEMBER_COOKIE]
        if (token) {
          const kv = yield* KvStore
          yield* kv.delete(`member_session:${token}`)
        }
        return new Response(null, {
          status: 204,
          headers: { "set-cookie": `${MEMBER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` }
        })
      }
    }

    if (resource === "member") {
      const member = yield* resolveMemberFromRequest(req)
      if (!member) return new Response(null, { status: 204 })
      if (req.method === "GET") {
        return jsonResponse(member)
      }
      if (req.method === "PUT") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const audience = yield* AudiencePort
        const updated = yield* audience.upsert({
          ...member,
          email: member.email,
          name: typeof body?.name === "string" ? body.name : member.name
        })
        return jsonResponse(updated)
      }
    }

    if (resource === "comments") {
      const comments = yield* CommentPort
      if (req.method === "GET") {
        const postId = url.searchParams.get("post_id") ?? segments[1]
        if (!postId) {
          return ghostError("post_id is required", 400, "ValidationError")
        }
        const list = yield* comments.listForPost(postId, { includePending: false })
        return jsonResponse({ comments: list })
      }
      if (req.method === "POST") {
        const member = yield* resolveMemberFromRequest(req)
        if (!member) {
          return ghostError("Member authentication is required to post comments", 401, "UnauthorizedError")
        }
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const payload = Array.isArray(body?.comments)
          ? (body.comments[0] as Record<string, unknown>)
          : (body ?? {})
        const postId = typeof payload.post_id === "string" ? payload.post_id : ""
        const rawHtml = typeof payload.html === "string" ? payload.html : ""
        const safeHtml = sanitizeInlineHtml(rawHtml).trim()
        if (!postId || !safeHtml) {
          return ghostError("post_id and valid html are required", 400, "ValidationError")
        }
        const created = yield* comments.create({
          postId,
          parentId: typeof payload.parent_id === "string" ? payload.parent_id : null,
          authorName: member.name || "Member",
          authorEmail: member.email,
          authorUrl: null,
          memberOrUserId: member.id,
          contentHtml: safeHtml,
          contentRaw: safeHtml.replace(/<[^>]+>/g, ""),
          status: "approved"
        })
        return jsonResponse({ comments: [created] }, 201)
      }
      if (req.method === "DELETE" && segments[1]) {
        const member = yield* resolveMemberFromRequest(req)
        if (!member) {
          return ghostError("Member authentication is required to delete comments", 401, "UnauthorizedError")
        }
        yield* comments.delete(segments[1])
        return new Response(null, { status: 204 })
      }
    }

    return ghostError("Members API route not found", 404, "NotFoundError")
  })
