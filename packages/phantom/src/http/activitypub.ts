import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { randomObjectId } from "../crypto.ts"
import { getSiteContext, listPosts } from "../repo.ts"
import { PHANTOM_VERSION, normalizeSiteUrl, nowIso } from "../types.ts"
import { ghostError, jsonResponse, readJsonBody } from "./utils.ts"

const AP_CONTENT_TYPE = "application/activity+json; charset=utf-8"

const apResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": AP_CONTENT_TYPE }
  })

const ensureLocalActor = (siteUrl: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const site = yield* getSiteContext(siteUrl)
    const host = new URL(normalizeSiteUrl(siteUrl)).host
    const handle = `index@${host}`
    const existing = yield* sql<{
      readonly id: string
      readonly handle: string
      readonly display_name: string
      readonly summary: string | null
      readonly public_key_pem: string
    }>`SELECT id, handle, display_name, summary, public_key_pem FROM phantom_activitypub_actors WHERE handle = ${handle} LIMIT 1`
    if (existing[0]) return existing[0]

    const now = nowIso()
    const id = randomObjectId()
    const publicKeyPem = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAPhantomCleanRoomActivityPubKeyPlaceholder000000000=\n-----END PUBLIC KEY-----"
    const privateKeyPem = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIPhantomCleanRoomActivityPubKeyPlaceholder0000=\n-----END PRIVATE KEY-----"
    yield* sql`
      INSERT INTO phantom_activitypub_actors (
        id, handle, display_name, summary, public_key_pem, private_key_pem, icon_url, created_at, updated_at
      )
      VALUES (
        ${id}, ${handle}, ${site.title}, ${site.description}, ${publicKeyPem}, ${privateKeyPem}, ${site.icon}, ${now}, ${now}
      )
    `
    return {
      id,
      handle,
      display_name: site.title,
      summary: site.description,
      public_key_pem: publicKeyPem
    }
  })

export const isActivityPubRequest = (req: Request, url: URL): boolean => {
  const p = url.pathname.replace(/\/+$/, "") || "/"
  if (
    p === "/.well-known/webfinger" ||
    p === "/.well-known/nodeinfo" ||
    p === "/.well-known/nodeinfo/2.1" ||
    p === "/actor" ||
    p === "/actor/inbox" ||
    p === "/actor/outbox" ||
    p === "/actor/followers"
  ) {
    return true
  }
  const accept = (req.headers.get("accept") ?? "").toLowerCase()
  if (p === "/" && (accept.includes("application/activity+json") || accept.includes("application/ld+json"))) {
    return true
  }
  return false
}

export const handleActivityPub = (req: Request, url: URL, siteUrl: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const baseUrl = normalizeSiteUrl(siteUrl)
    const host = new URL(baseUrl).host
    const p = url.pathname.replace(/\/+$/, "") || "/"
    const actor = yield* ensureLocalActor(baseUrl)
    const actorUri = `${baseUrl}/actor`

    if (p === "/.well-known/webfinger") {
      const resource = url.searchParams.get("resource") ?? `acct:index@${host}`
      return new Response(
        JSON.stringify({
          subject: resource,
          aliases: [actorUri, baseUrl],
          links: [
            { rel: "self", type: "application/activity+json", href: actorUri },
            { rel: "http://webfinger.net/rel/profile-page", type: "text/html", href: baseUrl }
          ]
        }),
        { status: 200, headers: { "content-type": "application/jrd+json; charset=utf-8" } }
      )
    }

    if (p === "/.well-known/nodeinfo") {
      return jsonResponse({
        links: [
          {
            rel: "http://nodeinfo.diaspora.software/ns/schema/2.1",
            href: `${baseUrl}/.well-known/nodeinfo/2.1`
          }
        ]
      })
    }

    if (p === "/.well-known/nodeinfo/2.1") {
      const postsCount = (yield* sql<{ readonly c: number }>`SELECT COUNT(*) AS c FROM posts WHERE status = 'published'`)[0]?.c ?? 0
      return jsonResponse({
        version: "2.1",
        software: { name: "phantom", version: PHANTOM_VERSION },
        protocols: ["activitypub"],
        usage: { users: { total: 1 }, localPosts: postsCount },
        openRegistrations: false
      })
    }

    if (p === "/actor" || p === "/") {
      return apResponse({
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://w3id.org/security/v1"
        ],
        id: actorUri,
        type: "Person",
        preferredUsername: "index",
        name: actor.display_name,
        summary: actor.summary ?? "",
        url: baseUrl,
        inbox: `${actorUri}/inbox`,
        outbox: `${actorUri}/outbox`,
        followers: `${actorUri}/followers`,
        publicKey: {
          id: `${actorUri}#main-key`,
          owner: actorUri,
          publicKeyPem: actor.public_key_pem
        }
      })
    }

    if (p === "/actor/inbox" && req.method === "POST") {
      const activity = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      if (!activity || typeof activity.type !== "string") {
        return ghostError("Invalid ActivityPub payload", 400, "ValidationError")
      }
      const actorId = typeof activity.actor === "string" ? activity.actor : "unknown"
      const now = nowIso()
      yield* sql`
        INSERT INTO phantom_activitypub_activities (
          id, direction, activity_type, actor_uri, object_uri, payload_json, created_at
        )
        VALUES (
          ${randomObjectId()}, 'inbound', ${activity.type}, ${actorId},
          ${typeof activity.object === "string" ? activity.object : null},
          ${JSON.stringify(activity)}, ${now}
        )
      `
      if (activity.type === "Follow" && actorId !== "unknown") {
        yield* sql`
          INSERT INTO phantom_activitypub_followers (id, actor_uri, inbox_uri, status, created_at)
          VALUES (${randomObjectId()}, ${actorId}, ${`${actorId.replace(/\/+$/, "")}/inbox`}, 'accepted', ${now})
          ON CONFLICT(actor_uri) DO UPDATE SET status = 'accepted'
        `
      }
      if (activity.type === "Undo") {
        yield* sql`DELETE FROM phantom_activitypub_followers WHERE actor_uri = ${actorId}`
      }
      return apResponse({ accepted: true, type: activity.type }, 202)
    }

    if (p === "/actor/outbox") {
      const published = yield* listPosts({ siteUrl: baseUrl, type: "post", status: "published", limit: 20 })
      const orderedItems = published.posts.map((post) => ({
        id: `${baseUrl}/${post.slug}/#activity`,
        type: "Create",
        actor: actorUri,
        published: post.published_at ?? post.created_at,
        to: ["https://www.w3.org/ns/activitystreams#Public"],
        object: {
          id: post.url,
          type: "Article",
          attributedTo: actorUri,
          name: post.title,
          content: post.html,
          url: post.url,
          published: post.published_at ?? post.created_at
        }
      }))
      return apResponse({
        "@context": "https://www.w3.org/ns/activitystreams",
        id: `${actorUri}/outbox`,
        type: "OrderedCollection",
        totalItems: orderedItems.length,
        orderedItems
      })
    }

    if (p === "/actor/followers") {
      const followers = yield* sql<{ readonly actor_uri: string }>`
        SELECT actor_uri FROM phantom_activitypub_followers WHERE status = 'accepted' ORDER BY created_at DESC
      `
      return apResponse({
        "@context": "https://www.w3.org/ns/activitystreams",
        id: `${actorUri}/followers`,
        type: "OrderedCollection",
        totalItems: followers.length,
        orderedItems: followers.map((f) => f.actor_uri)
      })
    }

    return ghostError("ActivityPub endpoint not found", 404, "NotFoundError")
  })
