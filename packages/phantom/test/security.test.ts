import { describe, expect, it } from "bun:test"
import {
  compilePostNqlPredicate,
  compilePostNqlToSql,
  getStarterTheme,
  isDangerousHref,
  parseCookies,
  renderLexicalSync,
  renderThemeTemplate,
  sanitizeHref,
  sanitizeInlineHtml
} from "../src/index.ts"

describe("Phantom TS Security Regression Suite", () => {
  it("blocks dangerous URL schemes including data:text/html, SVG, control-char, and HTML-entity bypasses", () => {
    const malicious = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\x00javascript:alert(1)",
      "&#106;avascript:alert(1)",
      "&#x6a;avascript:alert(1)",
      "java&#x09;script:alert(1)",
      "javascript&colon;alert(1)",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "blob:https://spooky.sh/1234",
      "data:text/html,<script>alert(1)</script>",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "data:image/svg+xml,<svg onload=alert(1)>"
    ]
    for (const url of malicious) {
      expect(isDangerousHref(url)).toBe(true)
      expect(sanitizeHref(url)).toBe("#")
    }
    expect(sanitizeHref("https://spooky.sh/docs")).toBe("https://spooky.sh/docs")
    expect(sanitizeHref("/content/images/ok.webp")).toBe("/content/images/ok.webp")
    expect(sanitizeHref("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=")
  })

  it("sanitizes Koenig rich-text cards against XSS and guards against deep-nesting DoS", () => {
    const lexical = JSON.stringify({
      root: {
        type: "root",
        children: [
          { type: "callout", calloutText: `<a href="javascript:alert(1)" onclick="alert(2)">x</a><script>alert(3)</script>` },
          { type: "toggle", heading: `Q<img src=x onerror=alert(4)>`, content: `<p>A</p><svg onload=alert(5)></svg>` },
          { type: "header", heading: `H<script>alert(6)</script>`, subheading: `<div style="background:\\75 rl(https://evil.test)">s</div>` },
          { type: "product", productTitle: `P<iframe src="javascript:alert(7)"></iframe>`, productDescription: `<noembed><img title="</noembed><img src=x onerror=alert(8)>"></noembed>` },
          { type: "signup", header: `S<script>alert(9)</script>`, subheader: `<img src=x onerror=alert(10)>` },
          { type: "cta", html: `<p>Safe</p><script>alert(11)</script><a href="data:text/html,<script>1</script>">bad</a>` }
        ]
      }
    })
    const { html } = renderLexicalSync(lexical)
    const lower = html.toLowerCase()
    expect(lower).not.toContain("<script")
    expect(lower).not.toContain("onerror")
    expect(lower).not.toContain("onclick")
    expect(lower).not.toContain("onload=")
    expect(lower).not.toContain("<iframe")
    expect(lower).not.toContain("<svg")
    expect(lower).not.toContain("javascript:")
    expect(lower).not.toContain("data:text/html")
    expect(lower).not.toContain("style=")
    expect(html).toContain("<p>Safe</p>")

    // Deep nesting guard (> 64 levels)
    let nested: Record<string, unknown> = { type: "text", text: "leaf", format: 0 }
    for (let i = 0; i < 80; i++) {
      nested = { type: "quote", children: [nested] }
    }
    const deepRes = renderLexicalSync(JSON.stringify({ root: { type: "root", children: [nested] } }))
    expect(deepRes.errors.some((e) => e.includes("nesting depth"))).toBe(true)
  })

  it("blocks CSS injection via accent_color and dangerous URLs in Handlebars theme helpers", () => {
    const theme = getStarterTheme("Source")!
    const html = renderThemeTemplate(theme.files, "index.hbs", {
      site: {
        title: "Security Blog",
        description: "desc",
        url: "https://spooky.sh",
        logo: "javascript:alert(1)",
        icon: null,
        cover_image: "data:text/html,<script>1</script>",
        accent_color: "#ff0000; } body { background: url(https://evil.test/leak); }",
        locale: "en",
        timezone: "UTC",
        navigation: [{ label: "Evil", url: "java\tscript:alert(1)" }],
        secondary_navigation: [],
        twitter: null,
        facebook: null
      },
      contexts: ["home"],
      metaTitle: "Security Blog",
      ghostHeadHtml: "",
      ghostFootHtml: "",
      posts: []
    })
    expect(html).not.toContain("evil.test")
    expect(html.toLowerCase()).not.toContain("javascript:")
    expect(html.toLowerCase()).not.toContain("java\tscript:")
    expect(html).toContain(`href="#"`)
  })

  it("blocks prototype property access in NQL compiler & parseCookies and handles malformed cookie escapes", () => {
    expect(() => compilePostNqlToSql("constructor:foo")).toThrow()
    expect(() => compilePostNqlToSql("__proto__:foo")).toThrow()
    expect(() => compilePostNqlToSql("toString:foo")).toThrow()
    const pred = compilePostNqlPredicate("constructor:foo")
    expect(() => pred({} as never)).toThrow()

    const cookies = parseCookies("__proto__=polluted; constructor=bad; ok=val%201; broken=%E0%A4%A")
    expect(Object.getPrototypeOf(cookies)).toBeNull()
    expect(cookies["ok"]).toBe("val 1")
    expect(cookies["broken"]).toBe("%E0%A4%A")
    expect(cookies["__proto__"]).toBeUndefined()
  })

  it("sanitizes inline HTML comments against mXSS and CSS escapes", () => {
    const clean = sanitizeInlineHtml(`<p>Hello</p><script>alert(1)</script><a href="&#106;avascript:alert(2)" onmouseover="alert(3)">link</a>`)
    expect(clean).toContain("<p>Hello</p>")
    expect(clean.toLowerCase()).not.toContain("<script")
    expect(clean.toLowerCase()).not.toContain("javascript")
    expect(clean.toLowerCase()).not.toContain("onmouseover")
  })
})
