export interface StarterThemeBundle {
  readonly name: string
  readonly version: string
  readonly description: string
  readonly files: Record<string, string>
}

interface ThemeVisualSpec {
  readonly name: string
  readonly version: string
  readonly description: string
  readonly layoutClass: string
  readonly fontFamily: string
  readonly headingFont: string
  readonly bg: string
  readonly surface: string
  readonly text: string
  readonly muted: string
  readonly border: string
  readonly accentFallback: string
  readonly gridCols: string
  readonly heroStyle: string
}

const buildStarterTheme = (spec: ThemeVisualSpec): StarterThemeBundle => {
  const pkg = JSON.stringify(
    {
      name: spec.name.toLowerCase(),
      displayName: spec.name,
      description: spec.description,
      version: spec.version,
      engines: { ghost: ">=5.0.0" },
      license: "Apache-2.0",
      config: {
        posts_per_page: 12,
        image_sizes: {
          s: { width: 300 },
          m: { width: 600 },
          l: { width: 1000 },
          xl: { width: 2000 }
        }
      }
    },
    null,
    2
  )

  const css = `:root {
  --kage-accent: ${spec.accentFallback};
  --kage-bg: ${spec.bg};
  --kage-surface: ${spec.surface};
  --kage-text: ${spec.text};
  --kage-muted: ${spec.muted};
  --kage-border: ${spec.border};
}
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  font-family: ${spec.fontFamily};
  background: var(--kage-bg);
  color: var(--kage-text);
  line-height: 1.65;
}
a { color: inherit; text-decoration: none; }
a:hover { color: var(--kage-accent); }
.kage-shell { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
.kage-header {
  border-bottom: 1px solid var(--kage-border);
  padding: 20px 0;
  background: var(--kage-surface);
}
.kage-header-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
}
.kage-brand {
  font-family: ${spec.headingFont};
  font-size: 1.35rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.nav { display: flex; gap: 18px; list-style: none; margin: 0; padding: 0; }
.nav a { font-size: 0.95rem; color: var(--kage-muted); }
.nav a:hover { color: var(--kage-text); }
.kage-hero { ${spec.heroStyle} }
.kage-hero h1 { font-family: ${spec.headingFont}; font-size: clamp(2rem, 4vw, 3.1rem); margin: 0 0 12px; line-height: 1.15; }
.kage-hero p { color: var(--kage-muted); max-width: 640px; margin: 0; font-size: 1.1rem; }
.kage-feed {
  display: grid;
  grid-template-columns: ${spec.gridCols};
  gap: 28px;
  padding: 40px 0;
}
.kage-card {
  background: var(--kage-surface);
  border: 1px solid var(--kage-border);
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.kage-card:hover { transform: translateY(-2px); box-shadow: 0 10px 28px rgba(0,0,0,0.06); }
.kage-card-img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; }
.kage-card-body { padding: 20px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
.kage-card-tag { font-size: 0.78rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--kage-accent); }
.kage-card-title { font-family: ${spec.headingFont}; font-size: 1.25rem; margin: 0; line-height: 1.3; }
.kage-card-excerpt { color: var(--kage-muted); font-size: 0.95rem; margin: 0; }
.kage-card-meta { margin-top: auto; padding-top: 12px; font-size: 0.84rem; color: var(--kage-muted); display: flex; gap: 10px; }
.kage-article { max-width: 740px; margin: 48px auto; }
.kage-article h1 { font-family: ${spec.headingFont}; font-size: clamp(2rem, 4vw, 2.8rem); line-height: 1.15; margin: 8px 0 16px; }
.kage-article-meta { color: var(--kage-muted); font-size: 0.9rem; margin-bottom: 28px; display: flex; gap: 12px; flex-wrap: wrap; }
.kage-article-feature { width: 100%; border-radius: 12px; margin-bottom: 28px; }
.kage-content { font-size: 1.08rem; line-height: 1.75; }
.kage-content img { max-width: 100%; height: auto; border-radius: 8px; }
.kage-content pre { background: #16181d; color: #f1f5f9; padding: 16px; border-radius: 8px; overflow-x: auto; }
.kage-content blockquote { border-left: 3px solid var(--kage-accent); margin: 24px 0; padding: 4px 20px; color: var(--kage-muted); }
.kage-footer { border-top: 1px solid var(--kage-border); padding: 32px 0; margin-top: 64px; color: var(--kage-muted); font-size: 0.9rem; }
.kage-footer-inner { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; }
.pagination { display: flex; justify-content: space-between; align-items: center; padding: 20px 0; border-top: 1px solid var(--kage-border); }
@media (max-width: 768px) { .kage-feed { grid-template-columns: 1fr; } }
`

  const defaultHbs = `<!DOCTYPE html>
<html lang="{{@site.locale}}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{meta_title}}</title>
  <link rel="stylesheet" href="{{asset "css/screen.css"}}">
  {{#if @site.accent_color}}<style>:root { --kage-accent: {{@site.accent_color}}; }</style>{{/if}}
  {{ghost_head}}
</head>
<body class="{{body_class}} theme-${spec.layoutClass}">
  <header class="kage-header">
    <div class="kage-shell kage-header-inner">
      <a class="kage-brand" href="{{@site.url}}">{{@site.title}}</a>
      <nav aria-label="Primary">{{navigation}}</nav>
    </div>
  </header>
  <main class="kage-shell">
    {{{body}}}
  </main>
  <footer class="kage-footer">
    <div class="kage-shell kage-footer-inner">
      <span>&copy; {{date format="YYYY"}} {{@site.title}}</span>
      <nav aria-label="Secondary">{{navigation type="secondary"}}</nav>
    </div>
  </footer>
  {{ghost_foot}}
</body>
</html>`

  const postCardPartial = `<article class="kage-card {{post_class}}">
  {{#if feature_image}}
  <a href="{{url}}"><img class="kage-card-img" src="{{img_url feature_image size="m"}}" alt="{{title}}" loading="lazy"></a>
  {{/if}}
  <div class="kage-card-body">
    {{#if primary_tag}}<a class="kage-card-tag" href="{{primary_tag.url}}">{{primary_tag.name}}</a>{{/if}}
    <h2 class="kage-card-title"><a href="{{url}}">{{title}}</a></h2>
    <p class="kage-card-excerpt">{{excerpt words="28"}}</p>
    <div class="kage-card-meta">
      <time datetime="{{date format="YYYY-MM-DD"}}">{{date format="DD MMM YYYY"}}</time>
      <span>&middot;</span>
      <span>{{reading_time}}</span>
    </div>
  </div>
</article>`

  const indexHbs = `{{!< default}}
<section class="kage-hero">
  <h1>{{@site.title}}</h1>
  {{#if @site.description}}<p>{{@site.description}}</p>{{/if}}
</section>
<section class="kage-feed">
  {{#foreach posts}}
    {{> "post-card"}}
  {{/foreach}}
</section>
{{pagination}}`

  const postHbs = `{{!< default}}
{{#post}}
<article class="kage-article {{post_class}}">
  {{#if primary_tag}}<a class="kage-card-tag" href="{{primary_tag.url}}">{{primary_tag.name}}</a>{{/if}}
  <h1>{{title}}</h1>
  <div class="kage-article-meta">
    <span>By {{authors}}</span>
    <span>&middot;</span>
    <time datetime="{{date format="YYYY-MM-DD"}}">{{date format="DD MMM YYYY"}}</time>
    <span>&middot;</span>
    <span>{{reading_time}}</span>
  </div>
  {{#if feature_image}}
  <img class="kage-article-feature" src="{{img_url feature_image size="xl"}}" alt="{{title}}">
  {{/if}}
  <section class="kage-content">
    {{content}}
  </section>
  {{#if tags}}
  <footer class="kage-article-meta">Tags: {{tags separator=", "}}</footer>
  {{/if}}
</article>
{{/post}}`

  const pageHbs = `{{!< default}}
{{#page}}
<article class="kage-article {{post_class}}">
  <h1>{{title}}</h1>
  {{#if feature_image}}
  <img class="kage-article-feature" src="{{img_url feature_image size="xl"}}" alt="{{title}}">
  {{/if}}
  <section class="kage-content">
    {{content}}
  </section>
</article>
{{/page}}`

  const tagHbs = `{{!< default}}
{{#tag}}
<section class="kage-hero">
  <h1>{{name}}</h1>
  {{#if description}}<p>{{description}}</p>{{/if}}
  <p>{{plural ../pagination.total empty="No posts" singular="% post" plural="% posts"}}</p>
</section>
{{/tag}}
<section class="kage-feed">
  {{#foreach posts}}
    {{> "post-card"}}
  {{/foreach}}
</section>
{{pagination}}`

  const authorHbs = `{{!< default}}
{{#author}}
<section class="kage-hero">
  <h1>{{name}}</h1>
  {{#if bio}}<p>{{bio}}</p>{{/if}}
</section>
{{/author}}
<section class="kage-feed">
  {{#foreach posts}}
    {{> "post-card"}}
  {{/foreach}}
</section>
{{pagination}}`

  return {
    name: spec.name,
    version: spec.version,
    description: spec.description,
    files: {
      "package.json": pkg,
      "default.hbs": defaultHbs,
      "index.hbs": indexHbs,
      "post.hbs": postHbs,
      "page.hbs": pageHbs,
      "tag.hbs": tagHbs,
      "author.hbs": authorHbs,
      "partials/post-card.hbs": postCardPartial,
      "assets/css/screen.css": css
    }
  }
}

export const STARTER_THEMES: ReadonlyArray<StarterThemeBundle> = [
  buildStarterTheme({
    name: "Source",
    version: "1.4.0",
    description: "Editorial magazine & newsletter default theme",
    layoutClass: "source",
    fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    headingFont: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    bg: "#ffffff",
    surface: "#ffffff",
    text: "#15171a",
    muted: "#5f6c76",
    border: "#e5e7eb",
    accentFallback: "#ff1a75",
    gridCols: "repeat(auto-fill, minmax(310px, 1fr))",
    heroStyle: "padding: 56px 0 36px; border-bottom: 1px solid var(--kage-border);"
  }),
  buildStarterTheme({
    name: "Casper",
    version: "5.11.0",
    description: "Classic clean publication layout",
    layoutClass: "casper",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    headingFont: "Georgia, 'Times New Roman', serif",
    bg: "#f9fafb",
    surface: "#ffffff",
    text: "#111827",
    muted: "#6b7280",
    border: "#e2e8f0",
    accentFallback: "#15171a",
    gridCols: "repeat(auto-fill, minmax(320px, 1fr))",
    heroStyle: "padding: 64px 28px; margin-top: 24px; border-radius: 16px; background: #15171a; color: #ffffff;"
  }),
  buildStarterTheme({
    name: "Edition",
    version: "1.2.0",
    description: "Minimal newsletter-first reading stream",
    layoutClass: "edition",
    fontFamily: "'Newsreader', Georgia, serif",
    headingFont: "'Newsreader', Georgia, serif",
    bg: "#fcfbf8",
    surface: "#ffffff",
    text: "#1c1917",
    muted: "#78716c",
    border: "#e7e5e4",
    accentFallback: "#b45309",
    gridCols: "1fr",
    heroStyle: "padding: 64px 0 32px; max-width: 680px;"
  }),
  buildStarterTheme({
    name: "Headline",
    version: "1.3.0",
    description: "High-density multi-topic news grid",
    layoutClass: "headline",
    fontFamily: "'IBM Plex Sans', -apple-system, sans-serif",
    headingFont: "'IBM Plex Sans', -apple-system, sans-serif",
    bg: "#f4f4f5",
    surface: "#ffffff",
    text: "#09090b",
    muted: "#52525b",
    border: "#d4d4d8",
    accentFallback: "#2563eb",
    gridCols: "repeat(auto-fill, minmax(260px, 1fr))",
    heroStyle: "padding: 36px 0 24px; border-bottom: 2px solid var(--kage-text);"
  })
]

export const getStarterTheme = (name: string): StarterThemeBundle | undefined =>
  STARTER_THEMES.find((t) => t.name.toLowerCase() === name.toLowerCase())
