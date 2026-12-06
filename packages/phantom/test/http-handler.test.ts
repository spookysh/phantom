import { describe, expect, test } from "bun:test"
import { strToU8, zipSync } from "fflate"
import {
  ADMIN_SESSION_COOKIE,
  PhantomHookRegistry,
  createPhantomHandler,
  signGhostAdminJwt
} from "../src/index.ts"
import { createTestHarness } from "./harness.ts"

const SITE_URL = "https://phantom.example.test"

const req = (path: string, init?: RequestInit): Request =>
  new Request(`${SITE_URL}${path}`, init)

describe("createPhantomHandler — Full Ghost 6.80 HTTP Protocol", () => {
  test("Setup, Session Cookie Auth, Ghost HS256 JWT Auth, and Unauthorized Rejection", async () => {
    const { layer } = createTestHarness(SITE_URL)
    const handler = createPhantomHandler({
      siteUrl: SITE_URL,
      title: "Protocol Test",
      layer
    })

    // Setup status initially false
    const setupCheck1 = await handler(req("/ghost/api/admin/authentication/setup/"))
    expect(setupCheck1.status).toBe(200)
    expect(((await setupCheck1.json()) as any).setup[0].status).toBe(false)

    // Unauthenticated call to protected route returns 401
    const unauth = await handler(req("/ghost/api/admin/posts/"))
    expect(unauth.status).toBe(401)

    // Complete setup -> sets ghost-admin-api-session cookie
    const setupPost = await handler(
      req("/ghost/api/admin/authentication/setup/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          setup: [{ name: "Ada", email: "ada@example.test", password: "SuperSecretPassword123", blogTitle: "Ada Blog" }]
        })
      })
    )
    expect(setupPost.status).toBe(201)
    const setCookie = setupPost.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain(`${ADMIN_SESSION_COOKIE}=`)
    const sessionCookie = setCookie.split(";")[0]!

    // Verify /users/me/ works with session cookie
    const meRes = await handler(req("/ghost/api/admin/users/me/", { headers: { cookie: sessionCookie } }))
    expect(meRes.status).toBe(200)
    expect(((await meRes.json()) as any).users[0].email).toBe("ada@example.test")

    // Logout invalidates cookie
    const logoutRes = await handler(
      req("/ghost/api/admin/session/", { method: "DELETE", headers: { cookie: sessionCookie } })
    )
    expect(logoutRes.status).toBe(204)
    const afterLogout = await handler(req("/ghost/api/admin/users/me/", { headers: { cookie: sessionCookie } }))
    expect(afterLogout.status).toBe(401)

    // Re-login via POST /ghost/api/admin/session/
    const loginRes = await handler(
      req("/ghost/api/admin/session/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "ada@example.test", password: "SuperSecretPassword123" })
      })
    )
    expect(loginRes.status).toBe(201)
    const loginCookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!

    // Fetch API keys & authenticate via Ghost HS256 JWT
    const keysRes = await handler(req("/ghost/api/admin/api-keys/", { headers: { cookie: loginCookie } }))
    expect(keysRes.status).toBe(200)
    const apiKeys = ((await keysRes.json()) as any).api_keys as Array<{ id: string; type: string; secret: string }>
    const adminKey = apiKeys.find((k) => k.type === "admin")!
    expect(adminKey).toBeDefined()

    const jwt = await signGhostAdminJwt(adminKey.id, adminKey.secret)
    const configRes = await handler(
      req("/ghost/api/admin/config/", { headers: { authorization: `Ghost ${jwt}` } })
    )
    expect(configRes.status).toBe(200)
    expect(((await configRes.json()) as any).config.version).toBe("6.80.0")
  })

  test("Admin API, Content API (NQL + SearchPort), Members API (MailPort + CommentPort), ActivityPub, Feeds & SSR", async () => {
    const { layer, spies } = createTestHarness(SITE_URL)
    const hooks = new PhantomHookRegistry()
    hooks.register("phantom:post_html", "test-plugin", ({ html }) => `${html}\n<!--hook-post-html-->`)
    hooks.register("phantom:head_foot", "test-plugin", ({ head, foot }) => ({
      head: `${head}\n<meta name="x-phantom-hook" content="active">`,
      foot: `${foot}\n<!--hook-foot-->`
    }))

    const handler = createPhantomHandler({
      siteUrl: SITE_URL,
      title: "Phantom Press",
      adminEmail: "editor@example.test",
      adminPassword: "Password123!",
      adminName: "Chief Editor",
      jwtSecret: "standalone-test-secret",
      hooks,
      layer
    })

    const adminHeaders = {
      "content-type": "application/json",
      "x-spooky-admin-auth": "standalone-test-secret"
    }

    // 1. Admin shell HTML
    const shellRes = await handler(req("/ghost/"))
    expect(shellRes.status).toBe(200)
    expect(await shellRes.text()).toContain("Phantom Press — Phantom Admin")

    // 2. Get Content API key
    const keysRes = await handler(req("/ghost/api/admin/api-keys/", { headers: adminHeaders }))
    const apiKeys = ((await keysRes.json()) as any).api_keys as Array<{ id: string; type: string; secret: string }>
    const contentKey = apiKeys.find((k) => k.type === "content")!.secret

    // 3. Create tags, post (with Lexical), and page
    const tagRes = await handler(
      req("/ghost/api/admin/tags/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ tags: [{ name: "News", slug: "news", description: "Latest updates" }] })
      })
    )
    expect(tagRes.status).toBe(201)

    const lexicalDoc = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        children: [
          { type: "paragraph", children: [{ type: "text", text: "Hello world from Phantom Lexical!", format: 1 }] },
          { type: "callout", calloutEmoji: "🚀", calloutText: "Fast clean-room CMS", backgroundColor: "accent" }
        ]
      }
    })
    const createPostRes = await handler(
      req("/ghost/api/admin/posts/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          posts: [
            {
              title: "First Story",
              slug: "first-story",
              status: "published",
              featured: true,
              lexical: lexicalDoc,
              tags: [{ slug: "news" }]
            }
          ]
        })
      })
    )
    expect(createPostRes.status).toBe(201)
    const createdPost = ((await createPostRes.json()) as any).posts[0]
    expect(createdPost.html).toContain("<strong>Hello world from Phantom Lexical!</strong>")
    expect(createdPost.html).toContain("kg-callout-card-accent")

    // Revisions via RevisionStore
    const revRes = await handler(req(`/ghost/api/admin/posts/${createdPost.id}/revisions/`, { headers: adminHeaders }))
    expect(revRes.status).toBe(200)
    expect(((await revRes.json()) as any).revisions.length).toBe(1)

    // Create a Page
    const createPageRes = await handler(
      req("/ghost/api/admin/pages/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          pages: [{ title: "About Us", slug: "about", status: "published", html: "<p>About Phantom.</p>" }]
        })
      })
    )
    expect(createPageRes.status).toBe(201)

    // 4. Upload image via BlobStore & serve it publicly
    const imgForm = new FormData()
    imgForm.append("file", new File([new Uint8Array([1, 2, 3, 4])], "hero.png", { type: "image/png" }))
    const uploadRes = await handler(
      req("/ghost/api/admin/images/upload/", {
        method: "POST",
        headers: { "x-spooky-admin-auth": "standalone-test-secret" },
        body: imgForm
      })
    )
    expect(uploadRes.status).toBe(201)
    const uploadedImg = ((await uploadRes.json()) as any).images[0]
    expect(uploadedImg.url).toContain("/content/images/")
    const imgPath = new URL(uploadedImg.url).pathname
    const servedImg = await handler(req(imgPath))
    expect(servedImg.status).toBe(200)
    expect(servedImg.headers.get("content-type")).toBe("image/png")

    // 5. Upload custom theme zip via fflate + GScan validation + activate
    const validThemeZip = zipSync({
      "my-theme/package.json": strToU8(
        JSON.stringify({ name: "my-custom-theme", version: "1.0.0", engines: { ghost: ">=5.0.0" } })
      ),
      "my-theme/default.hbs": strToU8("<!doctype html><html><head>{{ghost_head}}</head><body>{{{body}}}{{ghost_foot}}</body></html>"),
      "my-theme/index.hbs": strToU8("{{!< default}}<main class='custom-home'>{{#foreach posts}}<h2>{{title}}</h2>{{/foreach}}</main>"),
      "my-theme/post.hbs": strToU8("{{!< default}}{{#post}}<article class='custom-post'><h1>{{title}}</h1>{{content}}</article>{{/post}}")
    })
    const themeForm = new FormData()
    themeForm.append("file", new File([new Uint8Array(validThemeZip)], "my-theme.zip", { type: "application/zip" }))
    const themeUploadRes = await handler(
      req("/ghost/api/admin/themes/upload/", {
        method: "POST",
        headers: { "x-spooky-admin-auth": "standalone-test-secret" },
        body: themeForm
      })
    )
    expect(themeUploadRes.status).toBe(201)

    const badThemeZip = zipSync({ "bad/index.hbs": strToU8("no package json or post.hbs") })
    const badUploadRes = await handler(
      req("/ghost/api/admin/themes/upload/", {
        method: "POST",
        headers: { "x-spooky-admin-auth": "standalone-test-secret" },
        body: new Uint8Array(badThemeZip)
      })
    )
    expect(badUploadRes.status).toBe(422)

    const activateRes = await handler(
      req("/ghost/api/admin/themes/Casper/activate/", { method: "PUT", headers: adminHeaders })
    )
    expect(activateRes.status).toBe(200)
    expect(((await activateRes.json()) as any).themes[0].active).toBe(true)

    // 6. Admin Members (AudiencePort), Translations, Redirects, Routes, Snippets, Webhooks, Plugins, DB export
    const memCreate = await handler(
      req("/ghost/api/admin/members/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ members: [{ email: "reader@example.test", name: "Reader One" }] })
      })
    )
    expect(memCreate.status).toBe(201)
    expect(spies.members.size).toBe(1)

    const transRes = await handler(
      req("/ghost/api/admin/translations/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ groupId: "g1", locale: "en", postId: createdPost.id })
      })
    )
    expect(transRes.status).toBe(201)

    const redirRes = await handler(
      req("/ghost/api/admin/redirects/", {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify([{ from: "/old-story", to: "/first-story/", permanent: true }])
      })
    )
    expect(redirRes.status).toBe(200)
    const redirHit = await handler(req("/old-story"))
    expect(redirHit.status).toBe(301)
    expect(redirHit.headers.get("location")).toBe(`${SITE_URL}/first-story/`)

    const routesPut = await handler(
      req("/ghost/api/admin/routes/", { method: "PUT", headers: adminHeaders, body: JSON.stringify({ yaml: "routes:\n" }) })
    )
    expect(routesPut.status).toBe(200)

    const pluginRes = await handler(
      req("/ghost/api/admin/plugins/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          slug: "seo-enhancer",
          name: "SEO Enhancer",
          version: "1.0.0",
          description: "Enhances head tags",
          sha256Hex: "abc123",
          hooks: ["phantom:head_foot"]
        })
      })
    )
    expect(pluginRes.status).toBe(201)

    const dbExport = await handler(req("/ghost/api/admin/db/", { headers: adminHeaders }))
    expect(dbExport.status).toBe(200)
    expect(((await dbExport.json()) as any).db[0].data.posts.length).toBe(2)

    // 7. Content API with key validation, NQL filter, and SearchPort
    const noKeyRes = await handler(req("/ghost/api/content/posts/"))
    expect(noKeyRes.status).toBe(401)

    const contentPostsRes = await handler(
      req(`/ghost/api/content/posts/?key=${contentKey}&filter=${encodeURIComponent("tag:news+featured:true")}`)
    )
    expect(contentPostsRes.status).toBe(200)
    expect(((await contentPostsRes.json()) as any).posts.length).toBe(1)

    const contentSlugRes = await handler(req(`/ghost/api/content/posts/slug/first-story/?key=${contentKey}`))
    expect(contentSlugRes.status).toBe(200)

    const searchRes = await handler(req(`/ghost/api/content/search/?key=${contentKey}&q=Lexical`))
    expect(searchRes.status).toBe(200)
    expect(((await searchRes.json()) as any).results.length).toBe(1)

    // 8. Members API: magic link (MailPort + KvStore), session exchange, comments (CommentPort)
    const magicRes = await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "magic@example.test", name: "Magic User" })
      })
    )
    expect(magicRes.status).toBe(201)
    expect(spies.sentMails.length).toBe(1)
    const tokenMatch = /token=([a-f0-9]+)/.exec(spies.sentMails[0]!.text ?? "")
    expect(tokenMatch).not.toBeNull()

    const exchangeRes = await handler(req(`/members/api/session/?token=${tokenMatch![1]}`))
    expect(exchangeRes.status).toBe(200)
    const memberCookie = (exchangeRes.headers.get("set-cookie") ?? "").split(";")[0]!

    const memberMeRes = await handler(req("/members/api/member/", { headers: { cookie: memberCookie } }))
    expect(memberMeRes.status).toBe(200)
    expect(((await memberMeRes.json()) as any).email).toBe("magic@example.test")

    const cmtCreate = await handler(
      req("/members/api/comments/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: memberCookie },
        body: JSON.stringify({ comments: [{ post_id: createdPost.id, html: "<p>Great article!</p>" }] })
      })
    )
    expect(cmtCreate.status).toBe(201)
    const cmtList = await handler(req(`/members/api/comments/?post_id=${createdPost.id}`))
    expect(cmtList.status).toBe(200)
    expect(((await cmtList.json()) as any).comments.length).toBe(1)

    // 9. ActivityPub WebFinger, NodeInfo, Actor, Inbox Follow, Followers, Outbox
    const wfRes = await handler(req("/.well-known/webfinger?resource=acct:index@phantom.example.test"))
    expect(wfRes.status).toBe(200)
    expect(((await wfRes.json()) as any).links[0].href).toBe(`${SITE_URL}/actor`)

    const niRes = await handler(req("/.well-known/nodeinfo/2.1"))
    expect(niRes.status).toBe(200)
    expect(((await niRes.json()) as any).software.name).toBe("phantom")

    const actorRes = await handler(req("/actor", { headers: { accept: "application/activity+json" } }))
    expect(actorRes.status).toBe(200)
    expect(((await actorRes.json()) as any).type).toBe("Person")

    const inboxRes = await handler(
      req("/actor/inbox", {
        method: "POST",
        headers: { "content-type": "application/activity+json" },
        body: JSON.stringify({ type: "Follow", actor: "https://remote.social/users/alice", object: `${SITE_URL}/actor` })
      })
    )
    expect(inboxRes.status).toBe(202)

    const followersRes = await handler(req("/actor/followers"))
    expect(((await followersRes.json()) as any).orderedItems).toContain("https://remote.social/users/alice")

    const outboxRes = await handler(req("/actor/outbox"))
    expect(((await outboxRes.json()) as any).totalItems).toBe(1)

    // 10. RSS, Sitemaps, Robots.txt
    const rssRes = await handler(req("/rss/"))
    expect(rssRes.status).toBe(200)
    expect(await rssRes.text()).toContain("First Story")

    const smRes = await handler(req("/sitemap.xml"))
    expect(smRes.status).toBe(200)
    expect(await smRes.text()).toContain("sitemap-posts.xml")

    const smPosts = await handler(req("/sitemap-posts.xml"))
    expect(await smPosts.text()).toContain(`${SITE_URL}/first-story/`)

    const robots = await handler(req("/robots.txt"))
    expect(await robots.text()).toContain("Disallow: /ghost/")

    // 11. Public SSR Frontend + Extension Hooks + Theme Assets
    const homeRes = await handler(req("/"))
    expect(homeRes.status).toBe(200)
    const homeHtml = await homeRes.text()
    expect(homeHtml).toContain("Phantom Press")
    expect(homeHtml).toContain("First Story")
    expect(homeHtml).toContain("theme-casper")
    expect(homeHtml).toContain('<meta name="x-phantom-hook" content="active">')
    expect(homeHtml).toContain("<!--hook-foot-->")

    const postPageRes = await handler(req("/first-story/"))
    expect(postPageRes.status).toBe(200)
    const postPageHtml = await postPageRes.text()
    expect(postPageHtml).toContain("Hello world from Phantom Lexical!")
    expect(postPageHtml).toContain("<!--hook-post-html-->")

    const tagPageRes = await handler(req("/tag/news/"))
    expect(tagPageRes.status).toBe(200)
    expect(await tagPageRes.text()).toContain("News")

    const authorPageRes = await handler(req("/author/chief-editor/"))
    expect(authorPageRes.status).toBe(200)
    expect(await authorPageRes.text()).toContain("Chief Editor")

    const cssRes = await handler(req("/assets/css/screen.css"))
    expect(cssRes.status).toBe(200)
    expect(cssRes.headers.get("content-type")).toContain("text/css")

    const aboutPageRes = await handler(req("/about/"))
    expect(aboutPageRes.status).toBe(200)
    expect(await aboutPageRes.text()).toContain("About Phantom.")

    const pagedRes = await handler(req("/page/1/"))
    expect(pagedRes.status).toBe(200)
  })

  test("Remaining Admin, Content, Members, ActivityPub, Sitemap & Extension routes", async () => {
    const { layer, spies } = createTestHarness(SITE_URL)
    const hooks = new PhantomHookRegistry()
    hooks.register("phantom:webhook_payload", "wh-plugin", ({ payload }) => ({ ...payload, signedBy: "wh-plugin" }))
    const transformed = await hooks.runWebhookPayload({ event: "post.published", payload: { id: "1" } })
    expect(transformed.signedBy).toBe("wh-plugin")

    const handler = createPhantomHandler({
      siteUrl: SITE_URL,
      title: "Coverage Check",
      adminEmail: "admin@example.test",
      adminPassword: "Password123!",
      jwtSecret: "cov-secret",
      hooks,
      layer
    })
    const adminHeaders = { "content-type": "application/json", "x-spooky-admin-auth": "cov-secret" }

    // Settings GET/PUT
    const setPut = await handler(
      req("/ghost/api/admin/settings/", {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({ settings: [{ key: "description", value: "New tagline" }] })
      })
    )
    expect(setPut.status).toBe(200)
    const setGet = await handler(req("/ghost/api/admin/settings/", { headers: adminHeaders }))
    expect(setGet.status).toBe(200)

    // Tiers & Newsletters
    const tierPost = await handler(
      req("/ghost/api/admin/tiers/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ tiers: [{ name: "Pro", type: "paid", monthly_price: 900, yearly_price: 9000 }] })
      })
    )
    expect(tierPost.status).toBe(201)

    const nlPost = await handler(
      req("/ghost/api/admin/newsletters/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ newsletters: [{ name: "Weekly Digest" }] })
      })
    )
    expect(nlPost.status).toBe(201)

    // Snippets & Webhooks CRUD
    const snipPost = await handler(
      req("/ghost/api/admin/snippets/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ snippets: [{ name: "Promo", lexical: "{}" }] })
      })
    )
    expect(snipPost.status).toBe(201)
    const snipId = ((await snipPost.json()) as any).snippets[0].id
    expect((await handler(req("/ghost/api/admin/snippets/", { headers: adminHeaders }))).status).toBe(200)
    expect((await handler(req(`/ghost/api/admin/snippets/${snipId}/`, { method: "DELETE", headers: adminHeaders }))).status).toBe(204)

    const whPost = await handler(
      req("/ghost/api/admin/webhooks/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ webhooks: [{ event: "post.published", target_url: "https://hooks.example.test/p" }] })
      })
    )
    expect(whPost.status).toBe(201)
    const whId = ((await whPost.json()) as any).webhooks[0].id
    expect((await handler(req("/ghost/api/admin/webhooks/", { headers: adminHeaders }))).status).toBe(200)
    expect((await handler(req(`/ghost/api/admin/webhooks/${whId}/`, { method: "DELETE", headers: adminHeaders }))).status).toBe(204)

    // Post PUT + Search-Replace + DELETE
    const pPost = await handler(
      req("/ghost/api/admin/posts/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ posts: [{ title: "Draft 1", html: "<p>https://legacy.test/x</p>", status: "published" }] })
      })
    )
    const postId = ((await pPost.json()) as any).posts[0].id
    const pPut = await handler(
      req(`/ghost/api/admin/posts/${postId}/`, {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({ posts: [{ title: "Updated 1" }] })
      })
    )
    expect(pPut.status).toBe(200)

    const srRes = await handler(
      req("/ghost/api/admin/search-replace/", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ fromUrl: "https://legacy.test", toUrl: "https://modern.test" })
      })
    )
    expect(srRes.status).toBe(200)
    expect(((await srRes.json()) as any).replacements).toBeGreaterThanOrEqual(1)

    // Content API full surface
    const keys = ((await (await handler(req("/ghost/api/admin/api-keys/", { headers: adminHeaders }))).json()) as any).api_keys as Array<{ type: string; secret: string }>
    const contentKey = keys.find((k) => k.type === "content")!.secret
    for (const p of [
      `/ghost/api/content/pages/?key=${contentKey}`,
      `/ghost/api/content/tags/?key=${contentKey}`,
      `/ghost/api/content/authors/?key=${contentKey}`,
      `/ghost/api/content/settings/?key=${contentKey}`,
      `/ghost/api/content/tiers/?key=${contentKey}`
    ]) {
      expect((await handler(req(p))).status).toBe(200)
    }

    // Members API site + authenticated comment lifecycle (unauthenticated POST/DELETE must fail with 401)
    expect((await handler(req("/members/api/site/"))).status).toBe(200)
    expect(
      (
        await handler(
          req("/members/api/comments/", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ post_id: postId, html: "<p>Anon comment</p>" })
          })
        )
      ).status
    ).toBe(401)

    await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "commenter@example.com", name: "Commenter" })
      })
    )
    const lastEmail = spies.sentMails[spies.sentMails.length - 1]!
    const magicToken = /token=([a-f0-9]+)/.exec(lastEmail.text ?? "")![1]!
    const memberSessRes = await handler(req(`/members/api/session/?token=${magicToken}`))
    expect(memberSessRes.status).toBe(200)
    const memberCookie = memberSessRes.headers.get("set-cookie")!.split(";")[0]!

    const cmt = await handler(
      req("/members/api/comments/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: memberCookie },
        body: JSON.stringify({ post_id: postId, html: "<p>Temp comment</p>" })
      })
    )
    expect(cmt.status).toBe(201)
    const cmtId = ((await cmt.json()) as any).comments[0].id
    expect((await handler(req(`/members/api/comments/${cmtId}/`, { method: "DELETE" }))).status).toBe(401)
    expect(
      (await handler(req(`/members/api/comments/${cmtId}/`, { method: "DELETE", headers: { cookie: memberCookie } }))).status
    ).toBe(204)
    expect(spies.comments.size).toBe(0)

    // ActivityPub root content negotiation & nodeinfo discovery
    const rootAp = await handler(req("/", { headers: { accept: "application/activity+json" } }))
    expect(rootAp.status).toBe(200)
    expect(((await rootAp.json()) as any).type).toBe("Person")
    expect((await handler(req("/.well-known/nodeinfo"))).status).toBe(200)

    // Sitemaps
    for (const p of ["/sitemap-pages.xml", "/sitemap-tags.xml", "/sitemap-authors.xml"]) {
      expect((await handler(req(p))).status).toBe(200)
    }

    // Delete post
    expect((await handler(req(`/ghost/api/admin/posts/${postId}/`, { method: "DELETE", headers: adminHeaders }))).status).toBe(204)
  })
})
