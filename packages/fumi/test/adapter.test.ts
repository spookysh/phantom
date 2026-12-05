import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { CmsAdapter } from "@spookysh/core/cms"
import { FumiCmsAdapterLive, phpSerialize, phpUnserialize, runFumiMigrations } from "../src/index.ts"
import { createTestFumiEnv } from "./helpers/in-memory-layer.ts"

describe("Fumi Migrations & FumiCmsAdapterLive", () => {
  it("runs idempotent migrations creating all 20 required tables", async () => {
    const env = createTestFumiEnv()
    const tables = await Effect.runPromise(
      Effect.gen(function* () {
        yield* runFumiMigrations
        // Second call must be idempotent
        yield* runFumiMigrations
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC
        `
        return rows.map((r) => r.name)
      }).pipe(Effect.provide(env.layer))
    )

    const expected = [
      "wp_posts",
      "wp_postmeta",
      "wp_options",
      "wp_terms",
      "wp_termmeta",
      "wp_term_taxonomy",
      "wp_term_relationships",
      "wp_users",
      "wp_usermeta",
      "wp_links",
      "fumi_media",
      "fumi_themes",
      "fumi_webhooks",
      "fumi_acf_field_groups",
      "fumi_post_types",
      "fumi_taxonomies",
      "fumi_wasm_plugins",
      "fumi_sessions",
      "fumi_redirects",
      "fumi_forms_submissions"
    ]
    for (const tbl of expected) {
      expect(tables).toContain(tbl)
    }
  })

  it("supports full CmsAdapter CRUD, taxonomies, media, themes, settings, PHP-safe URL search/replace, and FumiEngineFacet", async () => {
    const env = createTestFumiEnv("https://old.example.test")
    const fullLayer = FumiCmsAdapterLive.pipe(
      (adapterLayer) => adapterLayer
    )

    await Effect.runPromise(
      Effect.gen(function* () {
        const cms = yield* CmsAdapter
        expect(cms.engine).toBe("fumi")
        expect(cms.capabilities.supportsCustomPostTypes).toBe(true)
        expect(cms.capabilities.supportsPhpSerializedSearchReplace).toBe(true)

        // 1. Bootstrap site
        const boot = yield* cms.bootstrapSite({
          siteId: "site-1",
          title: "Fumi Blog",
          siteUrl: "https://old.example.test",
          adminEmail: "admin@example.test",
          adminName: "admin",
          theme: "ollie"
        })
        expect(boot.adminPath).toBe("/wp-admin")

        // 2. Taxonomies & Terms
        const taxes = yield* cms.listTaxonomies()
        expect(taxes.map((t) => t.slug)).toContain("category")
        expect(taxes.map((t) => t.slug)).toContain("post_tag")

        const techTerm = yield* cms.upsertTerm("category", { name: "Engineering", slug: "engineering" })
        const terms = yield* cms.listTerms("category")
        expect(terms.some((t) => t.id === techTerm.id)).toBe(true)

        // 3. Content CRUD
        const created = yield* cms.createContent({
          title: "Clean Room Architecture",
          slug: "clean-room-architecture",
          status: "published",
          markdown: "## Hello\n\nLink to https://old.example.test/about/",
          taxonomyTerms: [{ taxonomy: "category", termId: techTerm.id, slug: techTerm.slug, name: techTerm.name }]
        })
        expect(created.status).toBe("published")
        expect(created.html).toContain('<h2 class="wp-block-heading">Hello</h2>')
        expect(created.taxonomyTerms).toHaveLength(1)

        const fetched = yield* cms.getContent({ slug: "clean-room-architecture" })
        expect(fetched.id).toBe(created.id)

        const updated = yield* cms.updateContent(created.id, { title: "Updated Architecture" })
        expect(updated.title).toBe("Updated Architecture")

        const listed = yield* cms.listContent({ contentType: "post", limit: 20 })
        expect(listed.total).toBeGreaterThanOrEqual(2)

        // 4. Media upload & list
        const media = yield* cms.uploadMedia({
          filename: "hero.png",
          mimeType: "image/png",
          bytes: new Uint8Array([137, 80, 78, 71]),
          altText: "Hero banner"
        })
        expect(media.byteSize).toBe(4)
        expect(media.altText).toBe("Hero banner")
        const mediaPage = yield* cms.listMedia({ limit: 10 })
        expect(mediaPage.items.some((m) => m.id === media.id)).toBe(true)

        // 5. Settings & Themes
        const settings = yield* cms.updateSiteSettings({ title: "Fumi Press", accentColor: "#5344F4" })
        expect(settings.title).toBe("Fumi Press")
        expect(settings.accentColor).toBe("#5344F4")

        const themes = yield* cms.listThemes()
        expect(themes.length).toBe(4)
        const activated = yield* cms.activateTheme("spectra-one")
        expect(activated.name).toBe("spectra-one")
        expect(activated.active).toBe(true)

        // 6. FumiEngineFacet: CPTs, custom taxonomies, ACF groups/values, FSE templates, global styles
        expect(cms.engineFacet._engine).toBe("fumi")
        if (cms.engineFacet._engine === "fumi") {
          const facet = cms.engineFacet.fumi
          const cpt = yield* facet.upsertPostType({
            slug: "portfolio",
            label: "Portfolio",
            singularLabel: "Project",
            public: true,
            hasArchive: true,
            hierarchical: false,
            supports: ["title", "editor", "thumbnail"]
          })
          expect(cpt.slug).toBe("portfolio")
          expect((yield* facet.listPostTypes()).some((p) => p.slug === "portfolio")).toBe(true)

          const customTax = yield* facet.upsertCustomTaxonomy({
            slug: "industry",
            label: "Industries",
            hierarchical: true,
            postTypes: ["portfolio"]
          })
          expect(customTax.slug).toBe("industry")
          expect((yield* facet.listCustomTaxonomies()).some((t) => t.slug === "industry")).toBe(true)

          const acfGroup = yield* facet.upsertAcfFieldGroup({
            key: "group_project_meta",
            title: "Project Details",
            postTypes: ["portfolio"],
            active: true,
            fields: [{ key: "field_client", name: "client_name", label: "Client Name", type: "text" }]
          })
          expect(acfGroup.key).toBe("group_project_meta")
          expect((yield* facet.listAcfFieldGroups()).length).toBe(1)

          const acfVals = yield* facet.updatePostAcfValues(created.id, { client_name: "Acme Corp", year: 2026 })
          expect(acfVals["client_name"]).toBe("Acme Corp")
          expect((yield* facet.getPostAcfValues(created.id))["year"]).toBe(2026)

          yield* facet.upsertFseTemplate({
            slug: "single-portfolio",
            title: "Single Portfolio",
            type: "wp_template",
            content: "<!-- wp:post-title /--><!-- wp:post-content /-->"
          })
          const templates = yield* facet.listFseTemplates()
          expect(templates.some((t) => t.slug === "single-portfolio")).toBe(true)

          yield* facet.updateGlobalStyles({ styles: { color: { background: "#fafafa" } } })
          yield* facet.deletePostType("portfolio")
          expect((yield* facet.listPostTypes()).some((p) => p.slug === "portfolio")).toBe(false)
        }

        // 7. PHP-serialization-safe URL search & replace on wp_options
        const sql = yield* SqlClient.SqlClient
        const serializedOpt = phpSerialize({ cdn: "https://old.example.test/cdn", active: true })
        yield* sql`INSERT INTO wp_options (option_name, option_value) VALUES ('fumi_serialized_test', ${serializedOpt})`

        const sr = yield* cms.searchReplaceUrls({
          fromUrl: "https://old.example.test",
          toUrl: "https://new-domain.example.org"
        })
        expect(sr.replacements).toBeGreaterThanOrEqual(3)
        expect(sr.tablesTouched).toContain("wp_options")
        expect(sr.tablesTouched).toContain("wp_posts")

        const [optRow] = yield* sql<{ option_value: string }>`
          SELECT option_value FROM wp_options WHERE option_name = 'fumi_serialized_test'
        `
        const parsedOpt = phpUnserialize(optRow!.option_value) as Record<string, unknown>
        expect(parsedOpt["cdn"]).toBe("https://new-domain.example.org/cdn")

        // 8. Portable Export ZIP stream
        if (cms.streamPortableExportZip) {
          const chunks = yield* Stream.runCollect(cms.streamPortableExportZip())
          expect(chunks.length).toBe(1)
          // ZIP magic bytes PK\x03\x04
          expect(chunks[0]![0]).toBe(0x50)
          expect(chunks[0]![1]).toBe(0x4b)
        }

        // 9. Delete content
        yield* cms.deleteContent(created.id, { force: true })
      }).pipe(Effect.provide(fullLayer), Effect.provide(env.layer))
    )

    expect(env.routeChanges.length).toBeGreaterThan(0)
  })
})
