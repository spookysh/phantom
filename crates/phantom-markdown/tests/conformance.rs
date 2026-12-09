use phantom_markdown::{render_markdown, render_markdown_into};

#[test]
fn headings_h1_through_h6_and_inline_formatting() {
    let md = "# H1 **Bold**\n\n## H2 *Italic*\n\n### H3 `code`\n\n#### H4\n\n##### H5\n\n###### H6\n";
    let html = render_markdown(md);
    assert!(html.contains("<h1") && html.contains("<strong>Bold</strong>") && html.contains("</h1>"), "got: {html}");
    assert!(html.contains("<h2") && html.contains("<em>Italic</em>") && html.contains("</h2>"), "got: {html}");
    assert!(html.contains("<h3") && html.contains("<code>code</code>") && html.contains("</h3>"), "got: {html}");
    assert!(html.contains("<h4") && html.contains("H4</h4>"), "got: {html}");
    assert!(html.contains("<h5") && html.contains("H5</h5>"), "got: {html}");
    assert!(html.contains("<h6") && html.contains("H6</h6>"), "got: {html}");
}

#[test]
fn inline_emphasis_strike_mark_and_snake_case_safety() {
    let md = "Text with **bold**, __strong__, *italic*, _em_, ~~strike~~, ==mark==, and foo_bar_baz.";
    let html = render_markdown(md);
    assert!(html.contains("<strong>bold</strong>"), "got: {html}");
    assert!(html.contains("<strong>strong</strong>"), "got: {html}");
    assert!(html.contains("<em>italic</em>"), "got: {html}");
    assert!(html.contains("<em>em</em>"), "got: {html}");
    assert!(html.contains("<del>strike</del>") || html.contains("<s>strike</s>"), "got: {html}");
    assert!(html.contains("<mark>mark</mark>"), "got: {html}");
    assert!(html.contains("foo_bar_baz"), "snake_case should not be italicized: {html}");
}

#[test]
fn multi_backtick_inline_code_spans_commonmark_6_1() {
    // Exact pattern from why-use-ghost-in-2026.md that broke naive single-backtick parsers
    let md = "Markdown shortcuts work naturally (`##`, ```` ``` ````, `>`), plus `` `inner` ``.";
    let html = render_markdown(md);
    assert!(html.contains("<code>##</code>"), "got: {html}");
    assert!(html.contains("<code>```</code>"), "4-backtick code span failed: {html}");
    assert!(html.contains("<code>&gt;</code>"), "got: {html}");
    assert!(html.contains("<code>`inner`</code>"), "2-backtick code span failed: {html}");
}

#[test]
fn links_nested_bold_links_images_and_autolinks() {
    let md = concat!(
        "- **[Ghost Content API](https://ghost.org/docs/content-api/) and [Admin API](https://ghost.org/docs/admin-api/):** Full parity.\n",
        "- Visit https://spooky.sh/docs for guides.\n",
        "- ![Edge Diagram](https://spooky.sh/img/edge.png \"Fast Edge\")\n"
    );
    let html = render_markdown(md);
    assert!(html.contains("<ul>"), "got: {html}");
    assert!(html.contains("href=\"https://ghost.org/docs/content-api/\""), "got: {html}");
    assert!(html.contains("href=\"https://ghost.org/docs/admin-api/\""), "got: {html}");
    assert!(html.contains("<strong>"), "got: {html}");
    assert!(html.contains("href=\"https://spooky.sh/docs\""), "autolink missing: {html}");
    assert!(html.contains("<img") && html.contains("src=\"https://spooky.sh/img/edge.png\"") && html.contains("alt=\"Edge Diagram\""), "image missing: {html}");
    assert!(!html.contains("**"), "raw ** leaked: {html}");
}

#[test]
fn unordered_ordered_and_nested_lists() {
    let md = "- Alpha\n  - Nested A\n  - Nested B\n- Beta\n\n1. First\n2. Second\n3. Third\n";
    let html = render_markdown(md);
    assert!(html.contains("<ul>") && html.contains("<li>Alpha"), "got: {html}");
    assert!(html.contains("<li>Nested A</li>") && html.contains("<li>Beta</li>"), "got: {html}");
    assert!(html.contains("<ol>") && html.contains("<li>First</li>") && html.contains("<li>Third</li>"), "got: {html}");
}

#[test]
fn blockquotes_and_horizontal_rules() {
    let md = "> First quoted line with **bold**.\n> Second quoted line.\n\n---\n\nAfter rule.\n";
    let html = render_markdown(md);
    assert!(html.contains("<blockquote>") && html.contains("<strong>bold</strong>") && html.contains("</blockquote>"), "got: {html}");
    assert!(html.contains("<hr"), "got: {html}");
    assert!(html.contains("<p>After rule.</p>"), "got: {html}");
}

#[test]
fn fenced_code_blocks_with_blank_lines_and_html_escaping() {
    let md = "```rust\nfn main() {\n\n    println!(\"<script>alert(1)</script>\");\n}\n```\n";
    let html = render_markdown(md);
    assert!(html.contains("<pre><code class=\"language-rust\">"), "got: {html}");
    assert!(html.contains("fn main() {\n\n    println!("), "blank line inside code block lost: {html}");
    assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"), "HTML not escaped in code block: {html}");
    assert!(!html.contains("<script>"), "raw script tag leaked: {html}");
}

#[test]
fn gfm_pipe_tables_with_alignment_and_inline_markup() {
    let md = "| Host | Pricing | Speed |\n| :--- | :---: | ---: |\n| **Spooky** | `$29/mo` | 12ms |\n| [Ghost(Pro)](https://ghost.org) | $199+/mo | 361ms |\n";
    let html = render_markdown(md);
    assert!(html.contains("<table>"), "got: {html}");
    assert!(html.contains("<thead>") && html.contains("<tbody>"), "got: {html}");
    assert!(html.contains("<strong>Spooky</strong>"), "got: {html}");
    assert!(html.contains("<code>$29/mo</code>"), "got: {html}");
    assert!(html.contains("href=\"https://ghost.org\""), "got: {html}");
    assert!(!html.contains("| ---"), "raw table separator leaked: {html}");
}

#[test]
fn cjk_unicode_emoji_and_buffer_reuse() {
    let md = "## 日本語の見出し 👻\n\nSpookyは**超高速**なエッジ配信エンジンです。\n";
    let mut buf = String::new();
    render_markdown_into(md, &mut buf);
    assert_eq!(buf, render_markdown(md));
    assert!(buf.contains("日本語の見出し 👻"), "got: {buf}");
    assert!(buf.contains("<strong>超高速</strong>"), "got: {buf}");
}

#[test]
fn empty_and_whitespace_inputs_never_panic() {
    assert_eq!(render_markdown("").trim(), "");
    assert_eq!(render_markdown("   \n\n\t  ").trim(), "");
    // Unclosed fences and delimiters must degrade cleanly without panic
    let weird = "```js\nunclosed code\n\n**unclosed bold `unclosed code [unclosed link";
    let html = render_markdown(weird);
    assert!(!html.is_empty());
}
