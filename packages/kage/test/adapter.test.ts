import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { CmsAdapter } from "@spookysh/core/cms"
import { KageCmsAdapterLive, makeKageCmsAdapter, runKageMigrations } from "../src/index.ts"
import { createTestHarness } from "./harness.ts"

describe("Kage Migrations & KageCmsAdapterLive", () => {
  test("runKageMigrations creates all 25 tables idempotently and seeds defaults", async () => {
    const { layer, spies } = createTestHarness()
    const prog = Effect.gen(function*() {
      yield* runKageMigrations({ title: "My Kage Site" })
      // Running a second time must be completely idempotent
      yield* runKageMigrations({ title: "My Kage Site" })
    })
    await Effect.runPromise(prog.pipe(Effect.provide(layer)))

    const tables = (
      spies.db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
    ).map((r) => r.name)

    const expectedTables = [
      "posts",
      "posts_meta",
      "tags",
      "posts_tags",
      "users",
      "roles",
      "posts_authors",
      "settings",
      "custom_theme_settings",
      "snippets",
      "products",
      "benefits",
      "newsletters",
      "api_keys",
      "webhooks",
      "kage_post_translations",
      "kage_activitypub_actors",
      "kage_activitypub_activities",
      "kage_activitypub_followers",
      "kage_media",
      "kage_themes",
      "kage_routes",
      "kage_sessions",
      "kage_redirects",
      "kage_wasm_plugins"
    ]
    for (const tbl of expectedTables) {
      expect(tables).toContain(tbl)
    }

    const roles = spies.db.query("SELECT name FROM roles").all() as Array<{ name: string }>
    expect(roles.some((r) => r.name === "Owner")).toBe(true)

    const tiers = spies.db.query("SELECT slug, type FROM products").all() as Array<{ slug: string; type: string }>
    expect(tiers.some((t) => t.slug === "free" && t.type === "free")).toBe(true)

    const newsletters = spies.db.query("SELECT id FROM newsletters").all() as Array<{ id: string }>
    expect(newsletters.length).toBeGreaterThanOrEqual(1)
  })

  test("KageCmsAdapterLive full CRUD, media, themes, search-replace, and KageEngineFacet", async () => {
    const { layer, spies } = createTestHarness("https://cms.example.test")
    const fullLayer = Layer.provideMerge(KageCmsAdapterLive, layer)

    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const cms = yield* CmsAdapter
        expect(cms.engine).toBe("kage")
        expect(cms.capabilities.compatibilityTarget).toBe("Ghost 6.80")

        const boot = yield* cms.bootstrapSite({
          siteId: "site_42",
          title: "Spooky Press",
          siteUrl: "https://cms.example.test",
          adminEmail: "owner@example.test",
          adminName: "Owner",
          theme: "Casper",
          locale: "en"
        })
        expect(boot.adminPath).toBe("/ghost")

        // Settings
        const settings = yield* cms.getSiteSettings()
        expect(settings.title).toBe("Spooky Press")
        const updatedSettings = yield* cms.updateSiteSettings({ description: "Updated desc" })
        expect(updatedSettings.description).toBe("Updated desc")

        // Taxonomies & Terms
        const taxonomies = yield* cms.listTaxonomies()
        expect(taxonomies[0]?.slug).toBe("tag")
        const term = yield* cms.upsertTerm("tag", { name: "Releases", description: "Release notes" })
        expect(term.slug).toBe("releases")
        const terms = yield* cms.listTerms("tag")
        expect(terms.length).toBe(1)

        // Content CRUD
        const created = yield* cms.createContent({
          title: "Launch Announcement",
          status: "published",
          markdown: "# Hello\n\nVisit https://old.example.test/docs",
          taxonomyTerms: [{ taxonomy: "tag", termId: term.id, slug: term.slug, name: term.name }]
        })
        expect(created.slug).toBe("launch-announcement")
        expect(created.html).toContain("https://old.example.test/docs")

        const fetched = yield* cms.getContent({ slug: "launch-announcement" })
        expect(fetched.id).toBe(created.id)

        const updated = yield* cms.updateContent(created.id, {
          title: "Launch Announcement v2",
          featured: true
        })
        expect(updated.title).toBe("Launch Announcement v2")
        expect(updated.featured).toBe(true)

        const listed = yield* cms.listContent({ contentType: "post", termSlug: "releases", limit: 10 })
        expect(listed.total).toBe(1)

        // Media via BlobStore
        const media = yield* cms.uploadMedia({
          filename: "cover.png",
          mimeType: "image/png",
          bytes: new Uint8Array([137, 80, 78, 71]),
          altText: "Cover"
        })
        expect(media.publicUrl).toContain("https://cms.example.test/content/images/")
        const mediaList = yield* cms.listMedia({ limit: 10 })
        expect(mediaList.items.length).toBe(1)

        // Themes
        const themes = yield* cms.listThemes()
        expect(themes.length).toBe(4)
        expect(themes.find((t) => t.name === "Casper")?.active).toBe(true)
        const activated = yield* cms.activateTheme("Edition")
        expect(activated.name).toBe("Edition")
        expect(activated.active).toBe(true)

        // Search-Replace URLs
        const sr = yield* cms.searchReplaceUrls({
          fromUrl: "https://old.example.test",
          toUrl: "https://new.example.test"
        })
        expect(sr.replacements).toBeGreaterThanOrEqual(2)
        expect(sr.tablesTouched).toContain("posts")

        // KageEngineFacet
        expect(cms.engineFacet._engine).toBe("kage")
        if (cms.engineFacet._engine === "kage") {
          const facet = cms.engineFacet.kage
          const esPost = yield* cms.createContent({ title: "Anuncio", status: "published", html: "<p>Hola</p>" })
          yield* facet.linkPostTranslation({ groupId: "grp_launch", locale: "en", postId: created.id })
          yield* facet.linkPostTranslation({ groupId: "grp_launch", locale: "es", postId: esPost.id })
          const groups = yield* facet.listTranslationGroups()
          expect(groups[0]?.locales).toEqual({ en: created.id, es: esPost.id })

          yield* facet.putRoutesYaml("routes:\n  /about/: about\n")
          expect(yield* facet.getRoutesYaml()).toContain("/about/: about")

          const newsletters = yield* facet.listNewsletters()
          expect(newsletters.length).toBeGreaterThanOrEqual(1)
          const tiers = yield* facet.listMembershipTiers()
          expect(tiers.some((t) => t.slug === "free")).toBe(true)
        }

        // Delete
        yield* cms.deleteContent(created.id)
        return { createdId: created.id }
      }).pipe(Effect.provide(fullLayer))
    )

    // Verify ports were genuinely exercised
    expect(spies.revisions.get(`post:${result.createdId}`)?.length).toBe(2)
    expect(spies.blobs.size).toBe(1)
    expect(spies.routeNotifications.length).toBeGreaterThanOrEqual(2)
    expect(spies.searchDocs.has(result.createdId)).toBe(false)
  })

  test("makeKageCmsAdapter accepts custom config", async () => {
    const { layer } = createTestHarness("https://custom.test")
    const adapter = await Effect.runPromise(
      makeKageCmsAdapter({ siteId: "s_custom", siteUrl: "https://custom.test" }).pipe(Effect.provide(layer))
    )
    expect(adapter.engine).toBe("kage")
  })
})
