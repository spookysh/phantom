# `spookysh/phantom` — Public OSS Repository Guidelines (Apache-2.0)

1. **Zero Cloudflare IP Leakage (Hard CI Gate `scripts/verify-zero-cloud-leak.ts`):**
   - NEVER import or reference `@cloudflare/*`, `wrangler`, `@effect/sql-sqlite-do`, `@effect/sql-d1`, `cloudflare:workers`, `DurableObject*`, `R2Bucket`, `KVNamespace`, `D1Database`, `AnalyticsEngineDataset`, `ExecutionContext`, `wrangler.jsonc`, `SiteDO`, `PhantomSiteDO`, `SearchIndexDO`, `PostCommentsDO`, `CommentsIndexDO`, `AudienceDO`, `EmailDispatchDO`, `ExtensionDataDO`, `OverwatchDO`, `TENANTS_KV`, `SPRPK1`, `toast-blob`, `1_048_576`, `StoragePitr`, `spooky-admin-gate`, `spooky-preview-gate`, `_spooky/internal`, `_spooky/enter`, or `PLUGIN_SEAL_SECRET`.
   - All storage, search, comments, audience, revisions, blobs, KV, and mail go strictly through `@spookysh/phantom/ports` (`Effect` v4 `Context.Service` ports).
2. **100% Trademark Hygiene (`phantom`):**
   - NEVER use `"ghost"` or `"wordpress"` in any `package.json` `name`/`bin`, `Cargo.toml` `[package].name`/`[lib].name`/`[bin].name`/`[example].name`, or workspace directory name.
   - Use **`phantom`** *(Ghost 6.80-compatible engine)*.
   - Wire-level HTTP routes (`/ghost/api/*`, `/ghost/`, `/members/api/*`), cookies (`ghost-admin-api-session`), and Handlebars theme syntax (`{{ghost_head}}`, `{{ghost_foot}}`) stay 100% protocol-compatible.
3. **Canonical Effect v4 (`effect@4.2.0`):**
   - Use `Context.Service`, `Schema.Struct`, `Schema.Literals`, `Data.TaggedError`, `Layer`, and strict TypeScript (`tsc --noEmit` 0 errors).
4. **Process Safety:**
   - NEVER run `pkill`, `killall`, or kill shared processes; kill only child PIDs you spawned yourself.
