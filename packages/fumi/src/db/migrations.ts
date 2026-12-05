import { Effect } from "effect"
import { SqlClient, type SqlError } from "effect/sql"

export const FUMI_MIGRATION_STATEMENTS: ReadonlyArray<string> = [
  // 1. WordPress core tables
  `CREATE TABLE IF NOT EXISTS wp_posts (
    ID INTEGER PRIMARY KEY AUTOINCREMENT,
    post_author INTEGER NOT NULL DEFAULT 1,
    post_date TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    post_date_gmt TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    post_content BLOB NOT NULL DEFAULT '',
    post_title TEXT NOT NULL DEFAULT '',
    post_excerpt TEXT NOT NULL DEFAULT '',
    post_status TEXT NOT NULL DEFAULT 'publish',
    comment_status TEXT NOT NULL DEFAULT 'open',
    ping_status TEXT NOT NULL DEFAULT 'open',
    post_password TEXT NOT NULL DEFAULT '',
    post_name TEXT NOT NULL DEFAULT '',
    to_ping TEXT NOT NULL DEFAULT '',
    pinged TEXT NOT NULL DEFAULT '',
    post_modified TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    post_modified_gmt TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    post_content_filtered TEXT NOT NULL DEFAULT '',
    post_parent INTEGER NOT NULL DEFAULT 0,
    guid TEXT NOT NULL DEFAULT '',
    menu_order INTEGER NOT NULL DEFAULT 0,
    post_type TEXT NOT NULL DEFAULT 'post',
    post_mime_type TEXT NOT NULL DEFAULT '',
    comment_count INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS wp_postmeta (
    meta_id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL DEFAULT 0,
    meta_key TEXT DEFAULT NULL,
    meta_value TEXT DEFAULT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wp_options (
    option_id INTEGER PRIMARY KEY AUTOINCREMENT,
    option_name TEXT NOT NULL UNIQUE,
    option_value TEXT NOT NULL DEFAULT '',
    autoload TEXT NOT NULL DEFAULT 'yes'
  )`,

  `CREATE TABLE IF NOT EXISTS wp_terms (
    term_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    slug TEXT NOT NULL DEFAULT '',
    term_group INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS wp_termmeta (
    meta_id INTEGER PRIMARY KEY AUTOINCREMENT,
    term_id INTEGER NOT NULL DEFAULT 0,
    meta_key TEXT DEFAULT NULL,
    meta_value TEXT DEFAULT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wp_term_taxonomy (
    term_taxonomy_id INTEGER PRIMARY KEY AUTOINCREMENT,
    term_id INTEGER NOT NULL DEFAULT 0,
    taxonomy TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    parent INTEGER NOT NULL DEFAULT 0,
    count INTEGER NOT NULL DEFAULT 0,
    UNIQUE (term_id, taxonomy)
  )`,

  `CREATE TABLE IF NOT EXISTS wp_term_relationships (
    object_id INTEGER NOT NULL DEFAULT 0,
    term_taxonomy_id INTEGER NOT NULL DEFAULT 0,
    term_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (object_id, term_taxonomy_id)
  )`,

  `CREATE TABLE IF NOT EXISTS wp_users (
    ID INTEGER PRIMARY KEY AUTOINCREMENT,
    user_login TEXT NOT NULL UNIQUE,
    user_pass TEXT NOT NULL DEFAULT '',
    user_nicename TEXT NOT NULL DEFAULT '',
    user_email TEXT NOT NULL DEFAULT '',
    user_url TEXT NOT NULL DEFAULT '',
    user_registered TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    user_activation_key TEXT NOT NULL DEFAULT '',
    user_status INTEGER NOT NULL DEFAULT 0,
    display_name TEXT NOT NULL DEFAULT ''
  )`,

  `CREATE TABLE IF NOT EXISTS wp_usermeta (
    umeta_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL DEFAULT 0,
    meta_key TEXT DEFAULT NULL,
    meta_value TEXT DEFAULT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wp_links (
    link_id INTEGER PRIMARY KEY AUTOINCREMENT,
    link_url TEXT NOT NULL DEFAULT '',
    link_name TEXT NOT NULL DEFAULT '',
    link_image TEXT NOT NULL DEFAULT '',
    link_target TEXT NOT NULL DEFAULT '',
    link_description TEXT NOT NULL DEFAULT '',
    link_visible TEXT NOT NULL DEFAULT 'Y',
    link_owner INTEGER NOT NULL DEFAULT 1,
    link_rating INTEGER NOT NULL DEFAULT 0,
    link_updated TEXT NOT NULL DEFAULT '0000-00-00 00:00:00',
    link_rel TEXT NOT NULL DEFAULT '',
    link_notes TEXT NOT NULL DEFAULT '',
    link_rss TEXT NOT NULL DEFAULT ''
  )`,

  // 2. Fumi engine tables
  `CREATE TABLE IF NOT EXISTS fumi_media (
    id TEXT PRIMARY KEY,
    post_id INTEGER NOT NULL DEFAULT 0,
    storage_key TEXT NOT NULL UNIQUE,
    public_url TEXT NOT NULL,
    filename TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    byte_size INTEGER NOT NULL DEFAULT 0,
    width INTEGER DEFAULT NULL,
    height INTEGER DEFAULT NULL,
    alt_text TEXT DEFAULT NULL,
    caption TEXT DEFAULT NULL,
    sha256 TEXT DEFAULT NULL,
    variants_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_themes (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '1.0.0',
    description TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'fumi_fse_block',
    screenshot_url TEXT DEFAULT NULL,
    bundle_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    event TEXT NOT NULL,
    target_url TEXT NOT NULL,
    secret TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_acf_field_groups (
    group_key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    post_types_json TEXT NOT NULL DEFAULT '["post"]',
    active INTEGER NOT NULL DEFAULT 1,
    fields_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_post_types (
    slug TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    singular_label TEXT NOT NULL,
    rest_base TEXT NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 1,
    has_archive INTEGER NOT NULL DEFAULT 1,
    hierarchical INTEGER NOT NULL DEFAULT 0,
    menu_icon TEXT DEFAULT NULL,
    supports_json TEXT NOT NULL DEFAULT '["title","editor"]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_taxonomies (
    slug TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    rest_base TEXT NOT NULL,
    hierarchical INTEGER NOT NULL DEFAULT 0,
    post_types_json TEXT NOT NULL DEFAULT '["post"]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_wasm_plugins (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '1.0.0',
    description TEXT NOT NULL DEFAULT '',
    walrus_blob_id TEXT DEFAULT NULL,
    sha256_hex TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 0,
    hooks_json TEXT NOT NULL DEFAULT '[]',
    fuel_budget INTEGER NOT NULL DEFAULT 1000000,
    manifest_json TEXT NOT NULL DEFAULT '{}',
    installed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    user_login TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_redirects (
    id TEXT PRIMARY KEY,
    source_path TEXT NOT NULL UNIQUE,
    target_url TEXT NOT NULL,
    status_code INTEGER NOT NULL DEFAULT 301,
    enabled INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS fumi_forms_submissions (
    id TEXT PRIMARY KEY,
    form_id TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    submitter_ip TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'unread',
    created_at TEXT NOT NULL
  )`,

  // Indexes
  `CREATE INDEX IF NOT EXISTS idx_wp_posts_name ON wp_posts (post_name)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_posts_type_status_date ON wp_posts (post_type, post_status, post_date, ID)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_posts_parent ON wp_posts (post_parent)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_posts_author ON wp_posts (post_author)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_postmeta_post_key ON wp_postmeta (post_id, meta_key)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_terms_slug ON wp_terms (slug)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_term_taxonomy_tax ON wp_term_taxonomy (taxonomy)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_term_rel_tt ON wp_term_relationships (term_taxonomy_id)`,
  `CREATE INDEX IF NOT EXISTS idx_wp_usermeta_user_key ON wp_usermeta (user_id, meta_key)`,
  `CREATE INDEX IF NOT EXISTS idx_fumi_sessions_user ON fumi_sessions (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_fumi_media_post ON fumi_media (post_id)`,
  `CREATE INDEX IF NOT EXISTS idx_fumi_forms_form ON fumi_forms_submissions (form_id, created_at)`
]

export const runFumiMigrations: Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    for (const statement of FUMI_MIGRATION_STATEMENTS) {
      yield* sql.unsafe(statement)
    }
  })
