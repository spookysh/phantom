import { describe, expect, it } from "bun:test"
import { createFumiHandler, FumiHookRegistry, phpSerialize, phpUnserialize } from "../src/index.ts"
import { createTestFumiEnv } from "./helpers/in-memory-layer.ts"

const BASE = "https://demo.fumi.test"

describe("Fumi HTTP Router, WP 7.1.5 REST API, /fumi/v1 & /wp-cf/v1, Admin & FSE SSR", () => {
  it("handles discovery, batch v1 (207), ?rest_route, _method, OPTIONS, and auth flows", async () => {
    const env = createTestFumiEnv(BASE)
    const handler = createFumiHandler({
      siteId: "demo",
      siteUrl: BASE,
      title: "Fumi Demo Site",
      adminEmail: "admin@fumi.test",
      adminName: "admin",
      adminPassword: "super-secret-password",
      authSecret: "test-auth-secret",
      layer: env.layer
    })

    // 1. Discovery index /wp-json/
    const discRes = await handler(new Request(`${BASE}/wp-json/`))
    expect(discRes.status).toBe(200)
    const disc = (await discRes.json()) as Record<string, unknown>
    expect(disc["name"]).toBe("Fumi Demo Site")
    expect(disc["namespaces"]).toContain("wp/v2")
    expect(disc["namespaces"]).toContain("fumi/v1")
    expect(disc["namespaces"]).toContain("wp-cf/v1")

    // 2. ?rest_route=* alias
    const restRouteRes = await handler(new Request(`${BASE}/?rest_route=/wp/v2/types`))
    expect(restRouteRes.status).toBe(200)
    const types = (await restRouteRes.json()) as Record<string, unknown>
    expect(types["post"]).toBeDefined()
    expect(types["page"]).toBeDefined()

    // 3. OPTIONS discovery
    const optRes = await handler(new Request(`${BASE}/wp-json/wp/v2/posts`, { method: "OPTIONS" }))
    expect(optRes.status).toBe(200)
    expect(optRes.headers.get("allow")).toContain("POST")

    // 4. Cookie Login via /wp-json/fumi/v1/auth/login
    const loginRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "super-secret-password" })
      })
    )
    expect(loginRes.status).toBe(200)
    const setCookie = loginRes.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("wordpress_logged_in_")
    const cookiePair = setCookie.split(";")[0]!
    const loginBody = (await loginRes.json()) as { token: string; restNonce: string }
    expect(loginBody.restNonce).toBeTruthy()
    expect(loginBody.token).toBeTruthy()

    // 5. Session & Nonce endpoints + /users/me
    const sessionRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/session`, { headers: { cookie: cookiePair } })
    )
    const sessionData = (await sessionRes.json()) as { authenticated: boolean; user: { username: string } }
    expect(sessionData.authenticated).toBe(true)
    expect(sessionData.user.username).toBe("admin")

    const nonceRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/nonce`, { headers: { cookie: cookiePair } })
    )
    const nonceData = (await nonceRes.json()) as { ok: boolean; nonce: string }
    expect(nonceData.ok).toBe(true)

    const meRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/users/me`, {
        headers: { authorization: `Bearer ${loginBody.token}` }
      })
    )
    expect(meRes.status).toBe(200)
    expect(((await meRes.json()) as { username: string }).username).toBe("admin")

    // Basic Auth check
    const basicRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/users/me`, {
        headers: { authorization: `Basic ${btoa("admin:super-secret-password")}` }
      })
    )
    expect(basicRes.status).toBe(200)

    // 6. Batch v1 (`207 Multi-Status`)
    const batchRes = await handler(
      new Request(`${BASE}/wp-json/batch/v1`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookiePair,
          "x-wp-nonce": loginBody.restNonce
        },
        body: JSON.stringify({
          requests: [
            { method: "GET", path: "/wp/v2/statuses" },
            {
              method: "POST",
              path: "/wp/v2/posts",
              body: { title: "Batched Post", content: "<!-- wp:paragraph --><p>From batch</p><!-- /wp:paragraph -->", status: "publish" }
            }
          ]
        })
      })
    )
    expect(batchRes.status).toBe(207)
    const batchBody = (await batchRes.json()) as { responses: Array<{ status: number; body: Record<string, unknown> }> }
    expect(batchBody.responses).toHaveLength(2)
    expect(batchBody.responses[0]!.status).toBe(200)
    expect(batchBody.responses[1]!.status).toBe(201)
    const batchedId = batchBody.responses[1]!.body["id"] as number

    // 7. _method=DELETE override via POST
    const delOverrideRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/posts/${batchedId}?_method=DELETE&force=true`, {
        method: "POST",
        headers: { cookie: cookiePair, "x-wp-nonce": loginBody.restNonce }
      })
    )
    expect(delOverrideRes.status).toBe(200)
    expect(((await delOverrideRes.json()) as { deleted: boolean }).deleted).toBe(true)

    // 8. Logout clears session
    const logoutRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/logout`, {
        method: "POST",
        headers: { cookie: cookiePair }
      })
    )
    expect(logoutRes.status).toBe(200)
    const afterLogout = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/session`, { headers: { cookie: cookiePair } })
    )
    expect(((await afterLogout.json()) as { authenticated: boolean }).authenticated).toBe(false)
  })

  it("exercises all /wp/v2/* and /fumi/v1/* + /wp-cf/v1/* endpoints end-to-end", async () => {
    const env = createTestFumiEnv(BASE)
    const handler = createFumiHandler({
      siteUrl: BASE,
      title: "Full REST Test",
      adminEmail: "admin@fumi.test",
      adminName: "admin",
      adminPassword: "pw",
      authSecret: "secret-2",
      layer: env.layer
    })

    const authHeaders = {
      authorization: `Basic ${btoa("admin:pw")}`,
      "content-type": "application/json"
    }

    // 1. Register CPT & Custom Taxonomy & ACF Group via /fumi/v1 and verify /wp-cf/v1 alias
    const cptRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/post-types`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ slug: "product", label: "Products", singularLabel: "Product", restBase: "products" })
      })
    )
    expect(cptRes.status).toBe(201)

    const taxRes = await handler(
      new Request(`${BASE}/wp-json/wp-cf/v1/taxonomies`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ slug: "brand", label: "Brands", restBase: "brands", postTypes: ["product"] })
      })
    )
    expect(taxRes.status).toBe(201)

    const acfRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/acf/groups`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          key: "group_product",
          title: "Product Specs",
          postTypes: ["product"],
          fields: [{ key: "field_price", name: "price", label: "Price", type: "number" }]
        })
      })
    )
    expect(acfRes.status).toBe(201)

    // 2. Create Category, Tag, Custom Taxonomy Term
    const catRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/categories`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ name: "Announcements", slug: "announcements" })
      })
    )
    expect(catRes.status).toBe(201)
    const cat = (await catRes.json()) as { id: number }

    const tagRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/tags`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ name: "Featured", slug: "featured" })
      })
    )
    expect(tagRes.status).toBe(201)
    const tag = (await tagRes.json()) as { id: number }

    const brandRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/brands`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ name: "Spooky Labs", slug: "spooky-labs" })
      })
    )
    expect(brandRes.status).toBe(201)

    // 3. Create Post with ACF + categories + tags, then update & check revisions + search
    const postRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/posts`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          title: "Introducing Fumi Engine",
          content: "<!-- wp:paragraph --><p>Searchable quantum publishing engine.</p><!-- /wp:paragraph -->",
          status: "publish",
          categories: [cat.id],
          tags: [tag.id],
          acf: { subtitle: "Zero vendor lock-in" }
        })
      })
    )
    expect(postRes.status).toBe(201)
    const post = (await postRes.json()) as { id: number; acf: Record<string, unknown>; title: { rendered: string; raw: string } }
    expect(post.acf["subtitle"]).toBe("Zero vendor lock-in")
    expect(post.title.raw).toBe("Introducing Fumi Engine")

    const updateRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/posts/${post.id}`, {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ title: "Introducing Fumi Engine v2" })
      })
    )
    expect(updateRes.status).toBe(200)

    const revRes = await handler(new Request(`${BASE}/wp-json/wp/v2/posts/${post.id}/revisions`))
    const revs = (await revRes.json()) as Array<{ id: string }>
    expect(revs.length).toBeGreaterThanOrEqual(2)

    // Dynamic CPT endpoint /wp/v2/products
    const prodRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/products`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "Fumi Pro Kit", status: "publish", acf: { price: 99 } })
      })
    )
    expect(prodRes.status).toBe(201)
    expect(((await prodRes.json()) as { acf: { price: number } }).acf.price).toBe(99)

    // Posts list headers
    const listPostsRes = await handler(new Request(`${BASE}/wp-json/wp/v2/posts?per_page=10`))
    expect(listPostsRes.headers.get("x-wp-total")).toBeTruthy()
    expect(listPostsRes.headers.get("x-wp-totalpages")).toBe("1")

    // SearchPort endpoint
    const searchRes = await handler(new Request(`${BASE}/wp-json/wp/v2/search?search=quantum`))
    const searchHits = (await searchRes.json()) as Array<{ title: string }>
    expect(searchHits.some((h) => h.title.includes("Fumi Engine"))).toBe(true)

    // 4. Media upload via BlobStore
    const mediaRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/media`, {
        method: "POST",
        headers: {
          authorization: `Basic ${btoa("admin:pw")}`,
          "content-type": "image/png",
          "content-disposition": 'attachment; filename="logo.png"'
        },
        body: new Uint8Array([1, 2, 3, 4, 5])
      })
    )
    expect(mediaRes.status).toBe(201)
    const mediaJson = (await mediaRes.json()) as { source_url: string }
    expect(mediaJson.source_url).toContain("logo.png")
    expect(env.blobs.size).toBe(1)

    // 5. Comments via CommentPort
    const commentRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/comments`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ post: post.id, content: "Looks awesome!" })
      })
    )
    expect(commentRes.status).toBe(201)
    const commentsList = (await (
      await handler(new Request(`${BASE}/wp-json/wp/v2/comments?post=${post.id}`))
    ).json()) as Array<{ content: { raw: string } }>
    expect(commentsList).toHaveLength(1)
    expect(commentsList[0]!.content.raw).toBe("Looks awesome!")

    // 6. Users (subscriber stored via SubscriberPort)
    const subCreateRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/users`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ username: "reader1", email: "reader1@fumi.test", password: "reader-pw", roles: ["subscriber"] })
      })
    )
    expect(subCreateRes.status).toBe(201)
    const allUsers = (await (
      await handler(new Request(`${BASE}/wp-json/wp/v2/users`, { headers: authHeaders }))
    ).json()) as Array<{ username: string; is_subscriber: boolean }>
    expect(allUsers.some((u) => u.username === "reader1" && u.is_subscriber)).toBe(true)

    // 7. Settings, Templates, Template Parts, Patterns, Global Styles, Themes
    const settingsRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/settings`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ description: "Clean room WordPress engine" })
      })
    )
    expect(((await settingsRes.json()) as { description: string }).description).toBe("Clean room WordPress engine")

    const tmplRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/templates`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ slug: "page-custom", title: "Custom Page", content: "<!-- wp:post-content /-->" })
      })
    )
    expect(tmplRes.status).toBe(201)

    const patternsRes = await handler(new Request(`${BASE}/wp-json/wp/v2/block-patterns/patterns`))
    expect(((await patternsRes.json()) as Array<unknown>).length).toBeGreaterThan(0)

    const gsRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/global-styles`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ styles: { color: { text: "#222222" } } })
      })
    )
    expect(((await gsRes.json()) as { css: string }).css).toContain("color:#222222")

    // 8. Plugins (install, toggle, screen, action -> ExtensionStoragePort)
    const plugInstall = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/plugins/install`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ slug: "seo-toolkit", name: "SEO Toolkit", version: "1.2.0", enabled: false })
      })
    )
    expect(plugInstall.status).toBe(201)

    const plugToggle = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/plugins/seo-toolkit/toggle`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ enabled: true })
      })
    )
    expect(((await plugToggle.json()) as { plugin: { enabled: boolean } }).plugin.enabled).toBe(true)

    const plugAction = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/plugins/seo-toolkit/action`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ actionId: "save_settings", payload: { bannerText: "Verified SEO", mode: "strict" } })
      })
    )
    expect(plugAction.status).toBe(200)
    expect(env.extKvMap.has("seo-toolkit:settings")).toBe(true)

    const plugScreen = await handler(
      new Request(`${BASE}/wp-json/wp-cf/v1/plugins/seo-toolkit/screen`, { headers: authHeaders })
    )
    const screenJson = (await plugScreen.json()) as { ok: boolean; screen: { pluginSlug: string } }
    expect(screenJson.ok).toBe(true)
    expect(screenJson.screen.pluginSlug).toBe("seo-toolkit")

    // 9. Tools: PHP-serialized search-replace + WXR export/import + Webhooks + Redirects
    const phpVal = phpSerialize({ redirect: `${BASE}/old-landing` })
    env.db.query(`INSERT INTO wp_options (option_name, option_value) VALUES ('custom_php_opt', ?)`).run(phpVal)

    const srRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/tools/search-replace`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ fromUrl: BASE, toUrl: "https://migrated.fumi.dev" })
      })
    )
    expect(((await srRes.json()) as { replacements: number }).replacements).toBeGreaterThan(0)
    const updatedRow = env.db.query(`SELECT option_value FROM wp_options WHERE option_name = 'custom_php_opt'`).get() as {
      option_value: string
    }
    expect((phpUnserialize(updatedRow.option_value) as { redirect: string }).redirect).toBe(
      "https://migrated.fumi.dev/old-landing"
    )

    const wxrExportRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/tools/wxr-export`, { headers: authHeaders })
    )
    expect(wxrExportRes.status).toBe(200)
    const wxrXml = await wxrExportRes.text()
    expect(wxrXml).toContain("<wp:wxr_version>1.2</wp:wxr_version>")
    expect(wxrXml).toContain("Introducing Fumi Engine v2")

    const wxrImportRes = await handler(
      new Request(`${BASE}/wp-json/wp-cf/v1/tools/wxr-import`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ xml: wxrXml })
      })
    )
    expect(wxrImportRes.status).toBe(201)
    expect(((await wxrImportRes.json()) as { postsImported: number }).postsImported).toBeGreaterThan(0)

    const whRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/webhooks`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ event: "post.published", targetUrl: "https://hooks.example.test/wp" })
      })
    )
    expect(whRes.status).toBe(201)

    const redirRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/redirects`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ sourcePath: "/legacy-url", targetUrl: "/hello-world/", statusCode: 301 })
      })
    )
    expect(redirRes.status).toBe(201)
  })

  it("renders public SSR across all 4 starter themes, hooks, RSS, Sitemap, Robots, oEmbed, Redirects, 404, and /wp-admin", async () => {
    const env = createTestFumiEnv(BASE)
    const hooks = new FumiHookRegistry()
    hooks.onTheContent("test-ext", (html) => `${html}\n<div class="hook-injected">Hooked Content</div>`)
    hooks.onTheTitle("test-ext", (title) => `${title} ★`)
    hooks.onHeadFooter("test-ext", () => ({
      head: `<meta name="x-fumi-hook" content="active" />`,
      footer: `<!-- fumi-footer-hook -->`
    }))

    const handler = createFumiHandler({
      siteUrl: BASE,
      title: "SSR Publication",
      adminEmail: "admin@fumi.test",
      adminName: "admin",
      adminPassword: "pw",
      authSecret: "secret-ssr",
      hookRegistry: hooks,
      layer: env.layer
    })

    const authHeaders = {
      authorization: `Basic ${btoa("admin:pw")}`,
      "content-type": "application/json"
    }

    // Test all 4 starter themes on front page & single post
    for (const slug of ["twentytwentyfive", "frost", "ollie", "spectra-one"]) {
      const actRes = await handler(
        new Request(`${BASE}/wp-json/fumi/v1/themes/${slug}/activate`, {
          method: "POST",
          headers: authHeaders
        })
      )
      expect(actRes.status).toBe(200)

      const homeRes = await handler(new Request(`${BASE}/`))
      expect(homeRes.status).toBe(200)
      expect(homeRes.headers.get("x-fumi-theme")).toBe(slug)
      const homeHtml = await homeRes.text()
      expect(homeHtml).toContain("SSR Publication")
      expect(homeHtml).toContain("--wp--preset--color--")
      expect(homeHtml).toContain('name="x-fumi-hook"')
      expect(homeHtml).toContain("<!-- fumi-footer-hook -->")
    }

    // Single post SSR with hooks
    const singleRes = await handler(new Request(`${BASE}/hello-world/`))
    expect(singleRes.status).toBe(200)
    const singleHtml = await singleRes.text()
    expect(singleHtml).toContain("Hello world! ★")
    expect(singleHtml).toContain("Hooked Content")

    // Category archive SSR
    const catRes = await handler(new Request(`${BASE}/category/uncategorized/`))
    expect(catRes.status).toBe(200)
    expect(await catRes.text()).toContain("Uncategorized")

    // 404 SSR through active FSE theme
    const notFoundRes = await handler(new Request(`${BASE}/does-not-exist-404/`))
    expect(notFoundRes.status).toBe(404)
    expect(await notFoundRes.text()).toContain("Page Not Found")

    // RSS Feed, Sitemap, Robots, oEmbed
    const feedRes = await handler(new Request(`${BASE}/feed/`))
    expect(feedRes.status).toBe(200)
    expect(feedRes.headers.get("content-type")).toContain("application/rss+xml")
    expect(await feedRes.text()).toContain("<rss version=\"2.0\"")

    const sitemapRes = await handler(new Request(`${BASE}/sitemap.xml`))
    expect(sitemapRes.status).toBe(200)
    expect(await sitemapRes.text()).toContain("<urlset")

    const robotsRes = await handler(new Request(`${BASE}/robots.txt`))
    expect(robotsRes.status).toBe(200)
    expect(await robotsRes.text()).toContain("Sitemap:")

    const oembedRes = await handler(
      new Request(`${BASE}/oembed/1.0/embed?url=${encodeURIComponent(`${BASE}/hello-world/`)}`)
    )
    expect(oembedRes.status).toBe(200)
    expect(((await oembedRes.json()) as { title: string }).title).toBe("Hello world!")

    // Redirect execution
    await handler(
      new Request(`${BASE}/wp-json/fumi/v1/redirects`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ sourcePath: "/go-home", targetUrl: "/hello-world/", statusCode: 302 })
      })
    )
    const redirExec = await handler(new Request(`${BASE}/go-home`))
    expect(redirExec.status).toBe(302)
    expect(redirExec.headers.get("location")).toBe(`${BASE}/hello-world/`)

    // /wp-admin and /wp-login.php return 200 HTML
    const adminRes = await handler(new Request(`${BASE}/wp-admin`))
    expect(adminRes.status).toBe(200)
    expect(adminRes.headers.get("content-type")).toContain("text/html")

    const loginPageRes = await handler(new Request(`${BASE}/wp-login.php`))
    expect(loginPageRes.status).toBe(200)
    expect(loginPageRes.headers.get("content-type")).toContain("text/html")

    // Custom adminAssets map serving
    const customAdminHandler = createFumiHandler({
      siteUrl: BASE,
      adminAssets: new Map([
        ["index.html", { bytes: new TextEncoder().encode("<html><body>Custom Admin SPA</body></html>"), contentType: "text/html; charset=utf-8" }],
        ["assets/app.js", { bytes: new TextEncoder().encode("console.log('fumi');"), contentType: "application/javascript" }]
      ]),
      layer: env.layer
    })
    const customIndex = await customAdminHandler(new Request(`${BASE}/wp-admin/`))
    expect(customIndex.status).toBe(200)
    expect(await customIndex.text()).toContain("Custom Admin SPA")

    const customAsset = await customAdminHandler(new Request(`${BASE}/wp-admin/assets/app.js`))
    expect(customAsset.status).toBe(200)
    expect(customAsset.headers.get("content-type")).toContain("application/javascript")
  })

  it("enforces X-WP-Nonce on cookie-authenticated writes and supports /wp/v2/pages + DB wp_template_part overrides", async () => {
    const env = createTestFumiEnv(BASE)
    const handler = createFumiHandler({
      siteUrl: BASE,
      title: "Security & Overrides",
      adminEmail: "admin@fumi.test",
      adminName: "admin",
      adminPassword: "pw",
      authSecret: "secret-nonce-test",
      layer: env.layer
    })

    // Login with cookie
    const loginRes = await handler(
      new Request(`${BASE}/wp-json/fumi/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "pw" })
      })
    )
    const cookiePair = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!
    const { restNonce } = (await loginRes.json()) as { restNonce: string }

    // Write WITHOUT X-WP-Nonce must fail with 403
    const missingNonceRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/pages`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookiePair },
        body: JSON.stringify({ title: "Blocked Page", status: "publish" })
      })
    )
    expect(missingNonceRes.status).toBe(403)

    // Write WITH valid X-WP-Nonce succeeds
    const pageRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/pages`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookiePair, "x-wp-nonce": restNonce },
        body: JSON.stringify({
          title: "About Us",
          slug: "about-us",
          status: "publish",
          content: "<!-- wp:paragraph --><p>About our clean-room CMS.</p><!-- /wp:paragraph -->"
        })
      })
    )
    expect(pageRes.status).toBe(201)

    // Override header template part in DB via /wp/v2/template-parts
    const partRes = await handler(
      new Request(`${BASE}/wp-json/wp/v2/template-parts`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookiePair, "x-wp-nonce": restNonce },
        body: JSON.stringify({
          slug: "header",
          title: "Custom Header",
          content: '<!-- wp:paragraph --><p class="custom-db-header">DB OVERRIDE HEADER</p><!-- /wp:paragraph -->'
        })
      })
    )
    expect(partRes.status).toBe(201)

    // Render /about-us/ and verify DB template part override + page content appear
    const aboutHtml = await (await handler(new Request(`${BASE}/about-us/`))).text()
    expect(aboutHtml).toContain("DB OVERRIDE HEADER")
    expect(aboutHtml).toContain("About our clean-room CMS.")
  })
})
