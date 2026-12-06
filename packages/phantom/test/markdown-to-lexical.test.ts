import { describe, expect, it } from "bun:test"
import { markdownToLexical, renderLexicalSync } from "../src/lexical/index.ts"

describe("markdownToLexical -> renderLexicalSync", () => {
  it("renders inline bold, italic, code, strikethrough, and nested bold links", () => {
    const md = [
      "We built **Spooky** (`spooky.sh`) with *real* ~~bloat~~ speed.",
      "",
      "- **[Ghost Content API](https://ghost.org/docs/content-api/) and [Admin API](https://ghost.org/docs/admin-api/):** Full parity.",
      "- Supports `routes.yaml` and `foo_bar_baz` identifiers safely."
    ].join("\n")

    const html = renderLexicalSync(markdownToLexical(md)).html
    expect(html).toContain("<strong>Spooky</strong>")
    expect(html).toContain("<code>spooky.sh</code>")
    expect(html).toContain("<em>real</em>")
    expect(html).toContain("<s>bloat</s>")
    expect(html).toContain(
      '<ul><li><a href="https://ghost.org/docs/content-api/"><strong>Ghost Content API</strong></a>'
    )
    expect(html).toContain("<code>foo_bar_baz</code>")
    expect(html).not.toContain("**")
  })

  it("renders GFM pipe tables, ordered lists, blockquotes, and fenced code blocks with blank lines", () => {
    const md = [
      "| Host | Price |",
      "| --- | --- |",
      "| **Spooky** | `$29/mo` |",
      "",
      "1. First step",
      "2. Second step",
      "",
      "> Quoted **wisdom** here.",
      "",
      "```ts",
      "const a = 1",
      "",
      "const b = 2",
      "```"
    ].join("\n")

    const html = renderLexicalSync(markdownToLexical(md)).html
    expect(html).toContain("<table><thead><tr><th>Host</th><th>Price</th></tr></thead>")
    expect(html).toContain("<td><strong>Spooky</strong></td><td><code>$29/mo</code></td>")
    expect(html).toContain("<ol><li>First step</li><li>Second step</li></ol>")
    expect(html).toContain("<blockquote>Quoted <strong>wisdom</strong> here.</blockquote>")
    expect(html).toContain("const a = 1\n\nconst b = 2")
  })
})
