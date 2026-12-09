import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { randomHex, randomObjectId, randomUuid } from "../crypto.ts"
import { nowIso } from "../types.ts"

const MIGRATION_STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    profile_image TEXT,
    cover_image TEXT,
    bio TEXT,
    website TEXT,
    location TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    role_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    mobiledoc TEXT,
    lexical TEXT,
    html TEXT,
    plaintext TEXT,
    feature_image TEXT,
    featured INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'post',
    status TEXT NOT NULL DEFAULT 'draft',
    locale TEXT,
    visibility TEXT NOT NULL DEFAULT 'public',
    email_recipient_filter TEXT NOT NULL DEFAULT 'all',
    custom_excerpt TEXT,
    codeinjection_head TEXT,
    codeinjection_foot TEXT,
    custom_template TEXT,
    canonical_url TEXT,
    newsletter_id TEXT,
    email_only INTEGER NOT NULL DEFAULT 0,
    tier_ids TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS posts_meta (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL UNIQUE,
    og_image TEXT,
    og_title TEXT,
    og_description TEXT,
    twitter_image TEXT,
    twitter_title TEXT,
    twitter_description TEXT,
    meta_title TEXT,
    meta_description TEXT,
    feature_image_alt TEXT,
    feature_image_caption TEXT,
    email_subject TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT,
    feature_image TEXT,
    visibility TEXT NOT NULL DEFAULT 'public',
    meta_title TEXT,
    meta_description TEXT,
    accent_color TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS posts_tags (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS posts_authors (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    value TEXT,
    group_name TEXT NOT NULL DEFAULT 'site',
    type TEXT NOT NULL DEFAULT 'string',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS custom_theme_settings (
    id TEXT PRIMARY KEY,
    theme TEXT NOT NULL,
    key TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text',
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS snippets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    mobiledoc TEXT,
    lexical TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT,
    type TEXT NOT NULL DEFAULT 'free',
    active INTEGER NOT NULL DEFAULT 1,
    visibility TEXT NOT NULL DEFAULT 'public',
    monthly_price INTEGER,
    yearly_price INTEGER,
    currency TEXT,
    welcome_page_url TEXT,
    trial_days INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS benefits (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payment_tier_catalog (
    tier_id TEXT NOT NULL,
    payment_provider TEXT NOT NULL CHECK (payment_provider IN ('stripe', 'paddle')),
    external_product_id TEXT NOT NULL,
    external_price_monthly_id TEXT,
    external_price_yearly_id TEXT,
    tax_category TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tier_id, payment_provider)
  )`,
  `CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    tier_id TEXT NOT NULL,
    payment_provider TEXT NOT NULL DEFAULT 'stripe' CHECK (payment_provider IN ('stripe', 'paddle')),
    external_discount_id TEXT,
    cadence TEXT NOT NULL DEFAULT 'month',
    currency TEXT,
    discount_type TEXT NOT NULL DEFAULT 'percent',
    discount_amount INTEGER NOT NULL DEFAULT 0,
    duration TEXT NOT NULL DEFAULT 'once',
    duration_in_months INTEGER,
    display_title TEXT,
    display_description TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    redemption_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS member_subscriptions (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    payment_provider TEXT NOT NULL CHECK (payment_provider IN ('stripe', 'paddle')),
    external_subscription_id TEXT NOT NULL,
    external_customer_id TEXT NOT NULL,
    external_price_id TEXT,
    tier_id TEXT,
    status TEXT NOT NULL,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    current_period_start TEXT,
    current_period_end TEXT,
    trial_start_at TEXT,
    trial_end_at TEXT,
    plan_amount INTEGER NOT NULL DEFAULT 0,
    plan_currency TEXT NOT NULL DEFAULT 'usd',
    plan_interval TEXT NOT NULL DEFAULT 'month',
    card_last4 TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(payment_provider, external_subscription_id)
  )`,
  `CREATE TABLE IF NOT EXISTS member_feedback (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    score INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(member_id, post_id)
  )`,
  `CREATE TABLE IF NOT EXISTS newsletters (
    id TEXT PRIMARY KEY,
    uuid TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    slug TEXT NOT NULL UNIQUE,
    sender_name TEXT,
    sender_email TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    visibility TEXT NOT NULL DEFAULT 'members',
    subscribe_on_signup INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    secret TEXT NOT NULL,
    role_id TEXT,
    label TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    event TEXT NOT NULL,
    target_url TEXT NOT NULL,
    name TEXT,
    secret TEXT,
    status TEXT NOT NULL DEFAULT 'available',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_post_translations (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    locale TEXT NOT NULL,
    post_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    UNIQUE(group_id, locale)
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_activitypub_actors (
    id TEXT PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    summary TEXT,
    public_key_pem TEXT NOT NULL,
    private_key_pem TEXT NOT NULL,
    icon_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_activitypub_activities (
    id TEXT PRIMARY KEY,
    direction TEXT NOT NULL,
    activity_type TEXT NOT NULL,
    actor_uri TEXT NOT NULL,
    object_uri TEXT,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_activitypub_followers (
    id TEXT PRIMARY KEY,
    actor_uri TEXT NOT NULL UNIQUE,
    inbox_uri TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'accepted',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_media (
    id TEXT PRIMARY KEY,
    storage_key TEXT NOT NULL UNIQUE,
    public_url TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    alt_text TEXT,
    caption TEXT,
    sha256 TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_themes (
    name TEXT PRIMARY KEY,
    version TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    files_json TEXT NOT NULL,
    package_json TEXT NOT NULL,
    validation_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_routes (
    id TEXT PRIMARY KEY,
    yaml TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_redirects (
    id TEXT PRIMARY KEY,
    from_path TEXT NOT NULL UNIQUE,
    to_path TEXT NOT NULL,
    permanent INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS phantom_wasm_plugins (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    walrus_blob_id TEXT,
    sha256_hex TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    hooks_json TEXT NOT NULL DEFAULT '[]',
    fuel_budget INTEGER NOT NULL DEFAULT 1000000,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_posts_type_status ON posts(type, status, published_at)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_tags_post ON posts_tags(post_id)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_tags_tag ON posts_tags(tag_id)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_authors_post ON posts_authors(post_id)`,
  `CREATE INDEX IF NOT EXISTS idx_phantom_translations_group ON phantom_post_translations(group_id)`,
  `CREATE INDEX IF NOT EXISTS idx_member_subs_member ON member_subscriptions(member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_member_subs_customer ON member_subscriptions(payment_provider, external_customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_offers_tier ON offers(tier_id, status)`
]

export const DEFAULT_ROUTES_YAML = `routes:

collections:
  /:
    permalink: /{slug}/
    template: index

taxonomies:
  tag: /tag/{slug}/
  author: /author/{slug}/
`

const DEFAULT_SETTINGS: ReadonlyArray<{
  readonly key: string
  readonly value: string | null
  readonly group: string
  readonly type: string
}> = [
  { key: "title", value: "Phantom Publication", group: "site", type: "string" },
  { key: "description", value: "Thoughts, stories and ideas.", group: "site", type: "string" },
  { key: "logo", value: null, group: "site", type: "string" },
  { key: "cover_image", value: null, group: "site", type: "string" },
  { key: "icon", value: null, group: "site", type: "string" },
  { key: "accent_color", value: "#FF1A75", group: "site", type: "string" },
  { key: "locale", value: "en", group: "site", type: "string" },
  { key: "timezone", value: "Etc/UTC", group: "site", type: "string" },
  { key: "active_theme", value: "Source", group: "theme", type: "string" },
  { key: "codeinjection_head", value: null, group: "site", type: "string" },
  { key: "codeinjection_foot", value: null, group: "site", type: "string" },
  {
    key: "navigation",
    value: JSON.stringify([
      { label: "Home", url: "/" },
      { label: "About", url: "/about/" }
    ]),
    group: "site",
    type: "array"
  },
  {
    key: "secondary_navigation",
    value: JSON.stringify([{ label: "Sign up", url: "#/portal/" }]),
    group: "site",
    type: "array"
  },
  { key: "is_private", value: "false", group: "private", type: "boolean" },
  { key: "members_signup_access", value: "all", group: "members", type: "string" },
  { key: "comments_enabled", value: "all", group: "members", type: "string" },
  { key: "meta_title", value: null, group: "site", type: "string" },
  { key: "meta_description", value: null, group: "site", type: "string" },
  { key: "twitter", value: null, group: "site", type: "string" },
  { key: "facebook", value: null, group: "site", type: "string" }
]

const DEFAULT_ROLES: ReadonlyArray<{ readonly id: string; readonly name: string; readonly description: string }> = [
  { id: "role_owner", name: "Owner", description: "Publication Owner" },
  { id: "role_admin", name: "Administrator", description: "Administrators" },
  { id: "role_editor", name: "Editor", description: "Editors" },
  { id: "role_author", name: "Author", description: "Authors" },
  { id: "role_contributor", name: "Contributor", description: "Contributors" }
]

export const runPhantomMigrations = (opts?: { readonly title?: string; readonly locale?: string }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()

    for (const ddl of MIGRATION_STATEMENTS) {
      yield* sql.unsafe(ddl)
    }

    // Additive column migration for pre-existing databases created before trial_days existed.
    const productCols = yield* sql<{ readonly name: string }>`PRAGMA table_info(products)`
    if (!productCols.some((c) => c.name === "trial_days")) {
      yield* sql.unsafe(`ALTER TABLE products ADD COLUMN trial_days INTEGER NOT NULL DEFAULT 0`)
    }

    for (const role of DEFAULT_ROLES) {
      yield* sql`
        INSERT OR IGNORE INTO roles (id, name, description)
        VALUES (${role.id}, ${role.name}, ${role.description})
      `
    }

    for (const setting of DEFAULT_SETTINGS) {
      const effectiveValue =
        setting.key === "title" && opts?.title
          ? opts.title
          : setting.key === "locale" && opts?.locale
            ? opts.locale
            : setting.value
      yield* sql`
        INSERT OR IGNORE INTO settings (id, key, value, group_name, type, created_at, updated_at)
        VALUES (${randomObjectId()}, ${setting.key}, ${effectiveValue}, ${setting.group}, ${setting.type}, ${now}, ${now})
      `
    }

    yield* sql`
      INSERT OR IGNORE INTO products (
        id, name, slug, description, type, active, visibility,
        monthly_price, yearly_price, currency, welcome_page_url, created_at, updated_at
      )
      VALUES (
        'tier_free', 'Free', 'free', 'Free membership tier', 'free', 1, 'public',
        NULL, NULL, 'usd', NULL, ${now}, ${now}
      )
    `

    yield* sql`
      INSERT OR IGNORE INTO newsletters (
        id, uuid, name, description, slug, sender_name, sender_email,
        status, visibility, subscribe_on_signup, sort_order, created_at, updated_at
      )
      VALUES (
        'newsletter_default', ${randomUuid()}, ${opts?.title ?? "Phantom Publication"},
        'Default publication newsletter', 'default-newsletter',
        ${opts?.title ?? "Phantom Publication"}, NULL, 'active', 'members', 1, 0, ${now}, ${now}
      )
    `

    yield* sql`
      INSERT OR IGNORE INTO phantom_routes (id, yaml, updated_at)
      VALUES ('default', ${DEFAULT_ROUTES_YAML}, ${now})
    `

    const existingKeys = yield* sql<{ readonly type: string }>`SELECT type FROM api_keys`
    const hasContentKey = existingKeys.some((k) => k.type === "content")
    const hasAdminKey = existingKeys.some((k) => k.type === "admin")
    if (!hasContentKey) {
      yield* sql`
        INSERT INTO api_keys (id, type, secret, role_id, label, created_at, updated_at)
        VALUES (${randomObjectId()}, 'content', ${randomHex(13)}, NULL, 'Default Content API Key', ${now}, ${now})
      `
    }
    if (!hasAdminKey) {
      yield* sql`
        INSERT INTO api_keys (id, type, secret, role_id, label, created_at, updated_at)
        VALUES (${randomObjectId()}, 'admin', ${randomHex(32)}, 'role_admin', 'Default Admin API Key', ${now}, ${now})
      `
    }
  })
