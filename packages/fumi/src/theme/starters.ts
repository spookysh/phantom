/**
 * 4 Bundled Zero-PHP FSE Block Starter Themes:
 * - `twentytwentyfive` (Twenty Twenty-Five)
 * - `frost` (Frost)
 * - `ollie` (Ollie)
 * - `spectra-one` (Spectra One)
 */
import type { FseThemeBundle } from "./types.ts"

const makeHeaderPart = (bgColor: string, textColor: string): string =>
  `<!-- wp:group {"tagName":"div","backgroundColor":"${bgColor}","textColor":"${textColor}","style":{"spacing":{"padding":{"top":"var:preset|spacing|30","bottom":"var:preset|spacing|30","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group"><!-- wp:group {"align":"wide","layout":{"type":"flex","justifyContent":"space-between"}} -->
<div class="wp-block-group"><!-- wp:site-title {"level":1} /--><!-- wp:navigation /--></div>
<!-- /wp:group --></div>
<!-- /wp:group -->`

const makeFooterPart = (label: string, bgColor: string, textColor: string): string =>
  `<!-- wp:group {"tagName":"div","backgroundColor":"${bgColor}","textColor":"${textColor}","style":{"spacing":{"padding":{"top":"var:preset|spacing|40","bottom":"var:preset|spacing|40","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group"><!-- wp:group {"align":"wide","layout":{"type":"flex","justifyContent":"space-between"}} -->
<div class="wp-block-group"><!-- wp:site-title {"level":0} /--><!-- wp:paragraph {"fontSize":"small"} -->
<p>${label} &middot; Powered by Fumi</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group --></div>
<!-- /wp:group -->`

const makeStandardTemplates = (themeSlug: string, heroHeading: string, heroSubtitle: string): Readonly<Record<string, string>> => ({
  index: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:query {"query":{"perPage":10,"postType":"post","inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->
<!-- wp:post-date /-->
<!-- wp:post-excerpt {"moreText":"Read more"} /-->
<!-- /wp:post-template -->
<!-- wp:query-no-results --><!-- wp:paragraph --><p>No posts found.</p><!-- /wp:paragraph --><!-- /wp:query-no-results -->
<!-- wp:query-pagination --><!-- wp:query-pagination-previous /--><!-- wp:query-pagination-numbers /--><!-- wp:query-pagination-next /--><!-- /wp:query-pagination --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  home: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:heading {"level":1,"fontSize":"x-large"} -->
<h1 class="wp-block-heading">${heroHeading}</h1>
<!-- /wp:heading -->
<!-- wp:paragraph {"fontSize":"medium"} -->
<p>${heroSubtitle}</p>
<!-- /wp:paragraph -->
<!-- wp:separator /-->
<!-- wp:query {"query":{"perPage":10,"postType":"post","inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-featured-image {"isLink":true} /-->
<!-- wp:post-title {"isLink":true} /-->
<!-- wp:post-date /-->
<!-- wp:post-terms {"term":"category"} /-->
<!-- wp:post-excerpt {"moreText":"Continue reading"} /-->
<!-- /wp:post-template -->
<!-- wp:query-no-results --><!-- wp:paragraph --><p>No stories published yet.</p><!-- /wp:paragraph --><!-- /wp:query-no-results -->
<!-- wp:query-pagination --><!-- wp:query-pagination-previous /--><!-- wp:query-pagination-numbers /--><!-- wp:query-pagination-next /--><!-- /wp:query-pagination --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  single: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group" data-fumi-theme="${themeSlug}"><!-- wp:post-title {"level":1} /-->
<!-- wp:group {"layout":{"type":"flex"}} -->
<div class="wp-block-group"><!-- wp:post-date /--><!-- wp:post-author-name /--><!-- wp:post-terms {"term":"category"} /--></div>
<!-- /wp:group -->
<!-- wp:post-featured-image /-->
<!-- wp:post-content /-->
<!-- wp:post-terms {"term":"post_tag"} /-->
<!-- wp:separator /-->
<!-- wp:comments /--></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  page: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:post-title {"level":1} /-->
<!-- wp:post-featured-image /-->
<!-- wp:post-content /--></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  archive: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:query-title {"type":"archive"} /-->
<!-- wp:query {"query":{"perPage":10,"postType":"post","inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->
<!-- wp:post-date /-->
<!-- wp:post-excerpt /-->
<!-- /wp:post-template -->
<!-- wp:query-no-results --><!-- wp:paragraph --><p>Nothing in this archive yet.</p><!-- /wp:paragraph --><!-- /wp:query-no-results -->
<!-- wp:query-pagination --><!-- wp:query-pagination-previous /--><!-- wp:query-pagination-next /--><!-- /wp:query-pagination --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  search: `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:query-title {"type":"search"} /-->
<!-- wp:search /-->
<!-- wp:query {"query":{"perPage":10,"postType":"post","inherit":true}} -->
<div class="wp-block-query"><!-- wp:post-template -->
<!-- wp:post-title {"isLink":true} /-->
<!-- wp:post-excerpt /-->
<!-- /wp:post-template -->
<!-- wp:query-no-results --><!-- wp:paragraph --><p>No matching results found.</p><!-- /wp:paragraph --><!-- /wp:query-no-results --></div>
<!-- /wp:query --></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`,

  "404": `<!-- wp:template-part {"slug":"header","tagName":"header"} /-->
<!-- wp:group {"tagName":"main","style":{"spacing":{"padding":{"top":"var:preset|spacing|60","bottom":"var:preset|spacing|60","left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}},"layout":{"type":"constrained"}} -->
<main class="wp-block-group"><!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading">Page Not Found</h1>
<!-- /wp:heading -->
<!-- wp:paragraph -->
<p>The page you are looking for could not be found. Try searching below.</p>
<!-- /wp:paragraph -->
<!-- wp:search /--></main>
<!-- /wp:group -->
<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->`
})

const COMMON_SPACING_SIZES = [
  { slug: "20", name: "XS", size: "0.5rem" },
  { slug: "30", name: "Small", size: "1rem" },
  { slug: "40", name: "Medium", size: "1.5rem" },
  { slug: "50", name: "Large", size: "2.5rem" },
  { slug: "60", name: "XL", size: "4rem" }
] as const

const COMMON_FONT_SIZES = [
  { slug: "small", name: "Small", size: "0.875rem" },
  { slug: "medium", name: "Medium", size: "1.0625rem" },
  { slug: "large", name: "Large", size: "1.5rem" },
  { slug: "x-large", name: "Extra Large", size: "2.25rem" },
  { slug: "xx-large", name: "Huge", size: "3rem" }
] as const

export const STARTER_THEMES: ReadonlyArray<FseThemeBundle> = [
  {
    slug: "twentytwentyfive",
    name: "Twenty Twenty-Five",
    version: "1.0.0",
    description: "Versatile editorial Full-Site Editing block theme with clean typography and open whitespace.",
    author: "Fumi Contributors",
    kind: "fumi_fse_block",
    screenshotUrl: null,
    themeJson: {
      version: 3,
      settings: {
        layout: { contentSize: "720px", wideSize: "1200px" },
        color: {
          palette: [
            { slug: "base", name: "Base", color: "#FFFFFF" },
            { slug: "contrast", name: "Contrast", color: "#111111" },
            { slug: "accent-1", name: "Accent 1", color: "#FFEE58" },
            { slug: "accent-2", name: "Accent 2", color: "#F6CFF4" },
            { slug: "accent-3", name: "Accent 3", color: "#503AA8" },
            { slug: "accent-4", name: "Accent 4", color: "#686868" }
          ]
        },
        typography: {
          fontFamilies: [
            { slug: "body", name: "Manrope", fontFamily: "Manrope, system-ui, -apple-system, sans-serif" },
            { slug: "heading", name: "Newsreader", fontFamily: "Newsreader, Georgia, serif" }
          ],
          fontSizes: [...COMMON_FONT_SIZES]
        },
        spacing: { spacingSizes: [...COMMON_SPACING_SIZES] }
      },
      styles: {
        color: { background: "var:preset|color|base", text: "var:preset|color|contrast" },
        typography: { fontFamily: "var:preset|font-family|body", fontSize: "var:preset|font-size|medium", lineHeight: "1.65" },
        elements: {
          heading: { typography: { fontFamily: "var:preset|font-family|heading", lineHeight: "1.2" } },
          link: { color: { text: "var:preset|color|accent-3" } },
          button: {
            color: { background: "var:preset|color|contrast", text: "var:preset|color|base" },
            border: { radius: "4px" }
          }
        }
      },
      templateParts: [
        { name: "header", title: "Header", area: "header" },
        { name: "footer", title: "Footer", area: "footer" }
      ]
    },
    templates: makeStandardTemplates(
      "twentytwentyfive",
      "Stories & Essays",
      "A calm editorial space designed for effortless reading."
    ),
    parts: {
      header: makeHeaderPart("base", "contrast"),
      footer: makeFooterPart("Twenty Twenty-Five", "base", "accent-4")
    },
    patterns: [
      {
        name: "twentytwentyfive/hero-editorial",
        title: "Editorial Hero",
        description: "Centered editorial hero with heading, summary, and primary CTA button.",
        categories: ["featured", "banner"],
        content: `<!-- wp:group {"align":"wide","layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:heading {"level":1,"fontSize":"xx-large"} --><h1>Publish ideas that endure.</h1><!-- /wp:heading --><!-- wp:paragraph {"fontSize":"medium"} --><p>Craft clean long-form essays and structured pages with native block patterns.</p><!-- /wp:paragraph --><!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button {"text":"Start Reading","url":"/"} /--></div><!-- /wp:buttons --></div><!-- /wp:group -->`
      }
    ]
  },
  {
    slug: "frost",
    name: "Frost",
    version: "1.0.0",
    description: "Crisp monochrome agency and portfolio block theme built for high-contrast clarity.",
    author: "Fumi Contributors",
    kind: "fumi_fse_block",
    screenshotUrl: null,
    themeJson: {
      version: 3,
      settings: {
        layout: { contentSize: "760px", wideSize: "1240px" },
        color: {
          palette: [
            { slug: "base", name: "Base", color: "#FFFFFF" },
            { slug: "contrast", name: "Contrast", color: "#000000" },
            { slug: "primary", name: "Primary", color: "#0000FF" },
            { slug: "neutral", name: "Neutral", color: "#F5F5F5" }
          ]
        },
        typography: {
          fontFamilies: [
            { slug: "body", name: "Inter", fontFamily: "Inter, system-ui, sans-serif" },
            { slug: "heading", name: "Outfit", fontFamily: "Outfit, Inter, system-ui, sans-serif" }
          ],
          fontSizes: [...COMMON_FONT_SIZES]
        },
        spacing: { spacingSizes: [...COMMON_SPACING_SIZES] }
      },
      styles: {
        color: { background: "var:preset|color|base", text: "var:preset|color|contrast" },
        typography: { fontFamily: "var:preset|font-family|body", fontSize: "var:preset|font-size|medium", lineHeight: "1.6" },
        elements: {
          heading: { typography: { fontFamily: "var:preset|font-family|heading", fontWeight: "700", lineHeight: "1.15" } },
          link: { color: { text: "var:preset|color|primary" } },
          button: {
            color: { background: "var:preset|color|contrast", text: "var:preset|color|base" },
            border: { radius: "0px" }
          }
        }
      },
      templateParts: [
        { name: "header", title: "Header", area: "header" },
        { name: "footer", title: "Footer", area: "footer" }
      ]
    },
    templates: makeStandardTemplates(
      "frost",
      "Minimalist Portfolio",
      "Bold monochrome typography and grid precision."
    ),
    parts: {
      header: makeHeaderPart("contrast", "base"),
      footer: makeFooterPart("Frost", "contrast", "base")
    },
    patterns: [
      {
        name: "frost/two-column-cta",
        title: "Two-Column Agency CTA",
        description: "Minimal high-contrast two-column call to action.",
        categories: ["call-to-action", "columns"],
        content: `<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:heading {"level":2} --><h2>Build with clarity.</h2><!-- /wp:heading --></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Launch fast, accessible websites with pure block architecture.</p><!-- /wp:paragraph --><!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button {"text":"Get in Touch","url":"/contact/"} /--></div><!-- /wp:buttons --></div><!-- /wp:column --></div><!-- /wp:columns -->`
      }
    ]
  },
  {
    slug: "ollie",
    name: "Ollie",
    version: "1.0.0",
    description: "Modern SaaS, startup, and creator block theme with vibrant indigo accents.",
    author: "Fumi Contributors",
    kind: "fumi_fse_block",
    screenshotUrl: null,
    themeJson: {
      version: 3,
      settings: {
        layout: { contentSize: "780px", wideSize: "1260px" },
        color: {
          palette: [
            { slug: "base", name: "Base", color: "#FAFBFF" },
            { slug: "contrast", name: "Contrast", color: "#14111F" },
            { slug: "primary", name: "Primary", color: "#5344F4" },
            { slug: "primary-accent", name: "Primary Accent", color: "#ECEAFF" },
            { slug: "secondary", name: "Secondary", color: "#5B5870" }
          ]
        },
        typography: {
          fontFamilies: [
            { slug: "body", name: "Plus Jakarta Sans", fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" },
            { slug: "heading", name: "Plus Jakarta Sans", fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }
          ],
          fontSizes: [...COMMON_FONT_SIZES]
        },
        spacing: { spacingSizes: [...COMMON_SPACING_SIZES] }
      },
      styles: {
        color: { background: "var:preset|color|base", text: "var:preset|color|contrast" },
        typography: { fontFamily: "var:preset|font-family|body", fontSize: "var:preset|font-size|medium", lineHeight: "1.65" },
        elements: {
          heading: { typography: { fontFamily: "var:preset|font-family|heading", fontWeight: "700", lineHeight: "1.2" } },
          link: { color: { text: "var:preset|color|primary" } },
          button: {
            color: { background: "var:preset|color|primary", text: "var:preset|color|base" },
            border: { radius: "8px" }
          }
        }
      },
      templateParts: [
        { name: "header", title: "Header", area: "header" },
        { name: "footer", title: "Footer", area: "footer" }
      ]
    },
    templates: makeStandardTemplates(
      "ollie",
      "Launch Faster",
      "A modern publishing and product showcase foundation."
    ),
    parts: {
      header: makeHeaderPart("base", "contrast"),
      footer: makeFooterPart("Ollie", "primary-accent", "contrast")
    },
    patterns: [
      {
        name: "ollie/saas-hero",
        title: "SaaS Product Hero",
        description: "Feature-forward hero section with primary button.",
        categories: ["featured", "hero"],
        content: `<!-- wp:group {"backgroundColor":"primary-accent","layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:heading {"level":1} --><h1>Ship your product site in minutes.</h1><!-- /wp:heading --><!-- wp:paragraph --><p>Composable patterns, clean CSS tokens, zero legacy PHP.</p><!-- /wp:paragraph --><!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button {"text":"Get Started","url":"/"} /--></div><!-- /wp:buttons --></div><!-- /wp:group -->`
      }
    ]
  },
  {
    slug: "spectra-one",
    name: "Spectra One",
    version: "1.0.0",
    description: "High-speed marketing and editorial block system with slate & emerald visual hierarchy.",
    author: "Fumi Contributors",
    kind: "fumi_fse_block",
    screenshotUrl: null,
    themeJson: {
      version: 3,
      settings: {
        layout: { contentSize: "800px", wideSize: "1280px" },
        color: {
          palette: [
            { slug: "base", name: "Base", color: "#FFFFFF" },
            { slug: "contrast", name: "Contrast", color: "#0F172A" },
            { slug: "primary", name: "Primary", color: "#059669" },
            { slug: "surface", name: "Surface", color: "#F1F5F9" },
            { slug: "muted", name: "Muted", color: "#475569" }
          ]
        },
        typography: {
          fontFamilies: [
            { slug: "body", name: "DM Sans", fontFamily: "'DM Sans', system-ui, sans-serif" },
            { slug: "heading", name: "Space Grotesk", fontFamily: "'Space Grotesk', system-ui, sans-serif" }
          ],
          fontSizes: [...COMMON_FONT_SIZES]
        },
        spacing: { spacingSizes: [...COMMON_SPACING_SIZES] }
      },
      styles: {
        color: { background: "var:preset|color|base", text: "var:preset|color|contrast" },
        typography: { fontFamily: "var:preset|font-family|body", fontSize: "var:preset|font-size|medium", lineHeight: "1.6" },
        elements: {
          heading: { typography: { fontFamily: "var:preset|font-family|heading", fontWeight: "700", lineHeight: "1.2" } },
          link: { color: { text: "var:preset|color|primary" } },
          button: {
            color: { background: "var:preset|color|primary", text: "var:preset|color|base" },
            border: { radius: "6px" }
          }
        }
      },
      templateParts: [
        { name: "header", title: "Header", area: "header" },
        { name: "footer", title: "Footer", area: "footer" }
      ]
    },
    templates: makeStandardTemplates(
      "spectra-one",
      "Built for Speed",
      "Lightweight block publishing engineered for instant first paint."
    ),
    parts: {
      header: makeHeaderPart("surface", "contrast"),
      footer: makeFooterPart("Spectra One", "contrast", "base")
    },
    patterns: [
      {
        name: "spectra-one/feature-grid",
        title: "Three-Column Feature Grid",
        description: "Three equal columns highlighting key product benefits.",
        categories: ["columns", "featured"],
        content: `<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:heading {"level":3} --><h3>Fast SSR</h3><!-- /wp:heading --><!-- wp:paragraph --><p>Instant HTML output from Gutenberg block templates.</p><!-- /wp:paragraph --></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><!-- wp:heading {"level":3} --><h3>Portable</h3><!-- /wp:heading --><!-- wp:paragraph --><p>WXR 1.2 exports and PHP-safe URL migrations built in.</p><!-- /wp:paragraph --></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><!-- wp:heading {"level":3} --><h3>Extensible</h3><!-- /wp:heading --><!-- wp:paragraph --><p>Declarative plugins and custom post types out of the box.</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->`
      }
    ]
  }
]

export const getStarterTheme = (slug: string): FseThemeBundle | undefined =>
  STARTER_THEMES.find((t) => t.slug === slug)
