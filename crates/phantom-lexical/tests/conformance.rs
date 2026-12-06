use phantom_lexical::{
    lexical_from_html, render_lexical_fast, render_lexical_full, render_mobiledoc,
};

const SITE: &str = "https://blog.spooky.sh";

fn wrap_root(children_json: &str) -> String {
    format!(
        r#"{{"root":{{"type":"root","version":1,"direction":"ltr","format":"","indent":0,"children":[{children_json}]}}}}"#
    )
}

#[test]
fn text_format_bitmasks_all_7_and_combinations() {
    let doc = wrap_root(
        r#"{"type":"paragraph","version":1,"children":[
            {"type":"text","version":1,"text":"bold","format":1},
            {"type":"text","version":1,"text":"italic","format":2},
            {"type":"text","version":1,"text":"strike","format":4},
            {"type":"text","version":1,"text":"under","format":8},
            {"type":"text","version":1,"text":"code","format":16},
            {"type":"text","version":1,"text":"sub","format":32},
            {"type":"text","version":1,"text":"sup","format":64},
            {"type":"text","version":1,"text":"both","format":3},
            {"type":"text","version":1,"text":"<script>&\"'","format":0}
        ]}"#,
    );
    let html = render_lexical_full(&doc, SITE);
    assert!(html.contains("<strong>bold</strong>"), "got: {html}");
    assert!(html.contains("<em>italic</em>"), "got: {html}");
    assert!(html.contains("<s>strike</s>"), "got: {html}");
    assert!(html.contains("<u>under</u>"), "got: {html}");
    assert!(html.contains("<code>code</code>"), "got: {html}");
    assert!(html.contains("<sub>sub</sub>"), "got: {html}");
    assert!(html.contains("<sup>sup</sup>"), "got: {html}");
    assert!(html.contains("<strong>") && html.contains("<em>") && html.contains("both"), "got: {html}");
    assert!(html.contains("&lt;script&gt;&amp;"), "HTML not escaped: {html}");
    assert!(!html.contains("<script>"), "raw script tag leaked: {html}");
}

#[test]
fn headings_quotes_lists_links_breaks_and_rules() {
    let doc = wrap_root(
        r#"
        {"type":"extended-heading","version":1,"tag":"h2","children":[{"type":"extended-text","version":1,"text":"Hello World","format":0}]},
        {"type":"extended-quote","version":1,"children":[{"type":"extended-text","version":1,"text":"Wise words","format":2}]},
        {"type":"list","version":1,"listType":"bullet","tag":"ul","start":1,"children":[
            {"type":"listitem","version":1,"value":1,"children":[{"type":"extended-text","version":1,"text":"Item A","format":0}]},
            {"type":"listitem","version":1,"value":2,"children":[
                {"type":"link","version":1,"url":"https://spooky.sh","rel":"noopener","target":"_blank","children":[{"type":"extended-text","version":1,"text":"Spooky","format":1}]}
            ]}
        ]},
        {"type":"list","version":1,"listType":"number","tag":"ol","start":1,"children":[
            {"type":"listitem","version":1,"value":1,"children":[{"type":"extended-text","version":1,"text":"Step 1","format":0}]}
        ]},
        {"type":"horizontalrule","version":1},
        {"type":"paragraph","version":1,"children":[
            {"type":"text","version":1,"text":"Line 1","format":0},
            {"type":"linebreak","version":1},
            {"type":"text","version":1,"text":"Line 2","format":0}
        ]}
        "#,
    );
    let full_raw = render_lexical_full(&doc, SITE);
    let (errors_line, full) = full_raw.split_once('\n').unwrap_or(("[]", &full_raw));
    assert_eq!(errors_line, "[]", "unexpected lexical errors: {errors_line}");
    assert!(full.contains("<h2 id=\"hello-world\">Hello World</h2>"), "got: {full}");
    assert!(full.contains("<blockquote>") && full.contains("<em>Wise words</em>"), "got: {full}");
    assert!(full.contains("<ul><li>Item A</li><li><a") && full.contains("href=\"https://spooky.sh\""), "got: {full}");
    assert!(full.contains("<strong>Spooky</strong></a></li></ul>"), "got: {full}");
    assert!(full.contains("<ol><li>Step 1</li></ol>"), "got: {full}");
    assert!(full.contains("<hr>"), "got: {full}");
    assert!(full.contains("Line 1<br>Line 2"), "got: {full}");

    // Fast path must produce identical HTML when eligible
    if let Some(fast) = render_lexical_fast(&doc, SITE) {
        assert_eq!(fast, full, "render_lexical_fast diverged from render_lexical_full");
    }
}

#[test]
fn codeblock_markdown_html_and_paywall_cards() {
    let doc = wrap_root(
        r#"
        {"type":"codeblock","version":1,"language":"ts","code":"const x = 1 < 2;","caption":"Example"},
        {"type":"markdown","version":1,"markdown":"**From** markdown card with `code`."},
        {"type":"html","version":1,"html":"<div class=\"custom\">Raw HTML</div>"},
        {"type":"paywall","version":1}
        "#,
    );
    let html = render_lexical_full(&doc, SITE);
    assert!(html.contains("language-ts") && html.contains("const x = 1 &lt; 2;"), "got: {html}");
    assert!(html.contains("Example"), "got: {html}");
    assert!(html.contains("<strong>From</strong>") && html.contains("<code>code</code>"), "got: {html}");
    assert!(html.contains("<div class=\"custom\">Raw HTML</div>"), "got: {html}");
    assert!(html.contains("<!--members-only-->"), "paywall comment missing: {html}");
}

#[test]
fn email_only_cards_are_omitted_from_web_render() {
    let doc = wrap_root(
        r#"
        {"type":"paragraph","version":1,"children":[{"type":"text","version":1,"text":"Visible","format":0}]},
        {"type":"email","version":1,"html":"<p>Newsletter only secret</p>"},
        {"type":"email-cta","version":1,"html":"<p>Email CTA only</p>","segment":"status:free"}
        "#,
    );
    let html = render_lexical_full(&doc, SITE);
    assert!(html.contains("<p>Visible</p>"), "got: {html}");
    assert!(!html.contains("Newsletter only secret"), "email card leaked into web HTML: {html}");
    assert!(!html.contains("Email CTA only"), "email-cta card leaked into web HTML: {html}");
}

#[test]
fn lexical_from_html_round_trips_rich_html() {
    let src_html = concat!(
        "<h2>Round Trip</h2>",
        "<p>Hello <strong>world</strong> and <em>friends</em> with <code>code</code> and <a href=\"https://spooky.sh\">link</a>.</p>",
        "<ul><li>One</li><li>Two</li></ul>",
        "<blockquote><p>Quoted text</p></blockquote>",
        "<pre><code class=\"language-rust\">let a = 1;</code></pre>"
    );
    let lexical = lexical_from_html(src_html);
    assert!(lexical.contains("\"root\""), "invalid lexical json: {lexical}");
    let rendered = render_lexical_full(&lexical, SITE);
    assert!(rendered.contains("Round Trip"), "got: {rendered}");
    assert!(rendered.contains("<strong>world</strong>"), "got: {rendered}");
    assert!(rendered.contains("<em>friends</em>"), "got: {rendered}");
    assert!(rendered.contains("<code>code</code>"), "got: {rendered}");
    assert!(rendered.contains("https://spooky.sh"), "got: {rendered}");
    assert!(rendered.contains("<li>One</li>") && rendered.contains("<li>Two</li>"), "got: {rendered}");
    assert!(rendered.contains("Quoted text"), "got: {rendered}");
    assert!(rendered.contains("let a = 1;"), "got: {rendered}");
}

#[test]
fn mobiledoc_v0_3_renders_sections_markups_lists_and_cards() {
    let mobiledoc = r#"{
        "version": "0.3.1",
        "atoms": [],
        "cards": [
            ["hr", {}],
            ["html", {"html": "<div class=\"md-card\">Card</div>"}],
            ["markdown", {"markdown": "Mobiledoc **markdown** card"}]
        ],
        "markups": [["strong"], ["a", ["href", "https://spooky.sh"]]],
        "sections": [
            [1, "h2", [[0, [], 0, "Mobiledoc Heading"]]],
            [1, "p", [[0, [], 0, "Hello "], [0, [0], 1, "Ghost"], [0, [], 0, " at "], [0, [1], 1, "Spooky"]]],
            [3, "ul", [[[0, [], 0, "Bullet 1"]], [[0, [], 0, "Bullet 2"]]]],
            [10, 0],
            [10, 1],
            [10, 2]
        ]
    }"#;
    let html = render_mobiledoc(mobiledoc);
    assert!(html.contains("<h2") && html.contains("Mobiledoc Heading</h2>"), "got: {html}");
    assert!(html.contains("<strong>Ghost</strong>"), "got: {html}");
    assert!(html.contains("href=\"https://spooky.sh\"") && html.contains("Spooky</a>"), "got: {html}");
    assert!(html.contains("<ul><li>Bullet 1</li><li>Bullet 2</li></ul>"), "got: {html}");
    assert!(html.contains("<hr"), "got: {html}");
    assert!(html.contains("<div class=\"md-card\">Card</div>"), "got: {html}");
    assert!(html.contains("<strong>markdown</strong>"), "got: {html}");
}

#[test]
fn malformed_and_unknown_nodes_degrade_gracefully() {
    for bad in ["", "not json", "{}"] {
        let out = render_lexical_full(bad, SITE);
        let (errs, html) = out.split_once('\n').unwrap_or((&out, ""));
        assert!(errs.starts_with('['), "expected JSON error array prefix, got: {out}");
        assert_eq!(html, "", "malformed input must emit empty HTML, got: {out}");
    }
    let unknown = wrap_root(r#"{"type":"future-ghost-card-v99","version":1,"foo":"bar"}"#);
    // Must not panic
    let _ = render_lexical_full(&unknown, SITE);
}
