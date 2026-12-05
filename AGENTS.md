# `spookysh/cms` — Public OSS Repository Guidelines (Apache-2.0)

1. **Zero Cloudflare IP Leakage (Hard CI Gate `scripts/verify-zero-cloud-leak.ts`):**
   - NEVER import or reference `@cloudflare/*`, `wrangler`, `@effect/sql-sqlite-do`, `@effect/sql-d1`, `cloudflare:workers`, `DurableObject*`, `R2Bucket`, `KVNamespace`, `D1Database`, `AnalyticsEngineDataset`, `ExecutionContext`, `wrangler.jsonc`, `SiteDO`, `KageSiteDO`, `FumiSiteDO`, `SearchIndexDO`, `PostCommentsDO`, `CommentsIndexDO`, `SubscribersDO`, `AudienceDO`, `EmailDispatchDO`, `ExtensionDataDO`, `TENANTS_KV`, `SPRPK1`, `WPRPK1`, `toast-blob`, `1_048_576`, `StoragePitr`, `spooky-admin-gate`, `spooky-preview-gate`, `_spooky/internal`, `_spooky/enter`, or `PLUGIN_SEAL_SECRET`.
   - All storage, search, comments, subscribers, revisions, blobs, KV, and mail go strictly through `@spookysh/core/ports` (`Effect` v4 `Context.Service` ports).
2. **100% Trademark Hygiene (`kage` & `fumi`):**
   - NEVER use `"ghost"` or `"wordpress"` in any `package.json` `name`/`bin`, `Cargo.toml` `[package].name`/`[lib].name`, or workspace directory name.
   - Use **`kage`** *(Ghost 6.80-compatible engine)* and **`fumi`** *(WordPress 7.1.5-compatible engine)*.
   - Wire-level HTTP routes (`/ghost/api/*`, `/ghost/`, `/wp-json/*`, `/wp-admin`, `/wp-login.php`), cookies (`ghost-admin-api-session`, `wordpress_logged_in_*`), and theme/block syntax (`{{ghost_head}}`, `<!-- wp:paragraph -->`) stay 100% protocol-compatible.
3. **Canonical Effect v4 (`effect@4.2.0`):**
   - Use `Context.Service`, `Schema.Struct`, `Schema.Literals`, `Data.TaggedError`, `Layer`, and strict TypeScript (`tsc --noEmit` 0 errors).
4. **Process Safety:**
   - NEVER run `pkill`, `killall`, or kill shared processes; kill only child PIDs you spawned yourself.
