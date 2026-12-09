use phantom_lexical::{render_lexical_full, render_mobiledoc};

#[test]
fn mobiledoc_blocks_script_markup_tags_and_dangerous_urls_and_caption_xss() {
    // 1. Markup tag injection (`["script"]`, `["iframe"]`, `["svg"]`) + `a[href="javascript:..."]`
    let mobiledoc = r#"{
        "version": "0.3.1",
        "markups": [
            ["script"],
            ["iframe"],
            ["a", ["href", "javascript:alert(1)"]],
            ["a", ["href", "&#106;avascript:alert(2)"]],
            ["strong"]
        ],
        "atoms": [],
        "cards": [
            ["image", {"src": "javascript:alert(3)", "alt": "bad"}],
            ["image", {"src": "https://cdn.spooky.sh/ok.jpg", "alt": "ok", "caption": "<img src=x onerror=alert(4)><b>safe</b>"}]
        ],
        "sections": [
            [1, "p", [
                [0, [0], 1, "alert(1)"],
                [0, [1], 1, "frame"],
                [0, [2], 1, "badlink1"],
                [0, [3], 1, "badlink2"],
                [0, [4], 1, "boldok"]
            ]],
            [10, 0],
            [10, 1]
        ]
    }"#;

    let html = render_mobiledoc(mobiledoc);
    let lower = html.to_ascii_lowercase();
    assert!(!lower.contains("<script"), "mobiledoc emitted <script>: {html}");
    assert!(!lower.contains("<iframe"), "mobiledoc emitted <iframe>: {html}");
    assert!(!lower.contains("javascript:"), "mobiledoc emitted javascript: URL: {html}");
    assert!(!lower.contains("&#106;avascript"), "mobiledoc emitted entity javascript: URL: {html}");
    assert!(!lower.contains("onerror"), "mobiledoc caption emitted onerror: {html}");
    assert!(html.contains("<strong>boldok</strong>"));
    assert!(html.contains("https://cdn.spooky.sh/ok.jpg"));
    assert!(html.contains("<b>safe</b>"));
}

#[test]
fn lexical_blocks_dangerous_links_codeblock_caption_xss_and_deep_nesting_dos() {
    let lexical = r#"{
        "root": {
            "type": "root",
            "children": [
                {
                    "type": "paragraph",
                    "children": [
                        {
                            "type": "link",
                            "url": "javascript:alert(1)",
                            "children": [{"type": "text", "text": "bad1", "format": 0}]
                        },
                        {
                            "type": "link",
                            "url": "java\tscript:alert(2)",
                            "children": [{"type": "text", "text": "bad2", "format": 0}]
                        },
                        {
                            "type": "link",
                            "url": "https://spooky.sh",
                            "children": [{"type": "text", "text": "good", "format": 0}]
                        }
                    ]
                },
                {
                    "type": "codeblock",
                    "code": "let x = 1;",
                    "language": "rust",
                    "caption": "<script>alert(1)</script><img src=x onerror=alert(2)><em>Safe caption</em>"
                }
            ]
        }
    }"#;

    let packed = render_lexical_full(lexical, "https://spooky.sh");
    let lower = packed.to_ascii_lowercase();
    assert!(!lower.contains("javascript:"), "lexical link emitted javascript:: {packed}");
    assert!(!lower.contains("java\tscript"), "lexical link emitted tab-javascript: {packed}");
    assert!(!lower.contains("<script"), "codeblock caption emitted <script>: {packed}");
    assert!(!lower.contains("onerror"), "codeblock caption emitted onerror: {packed}");
    assert!(packed.contains(r#"href="https://spooky.sh""#));
    assert!(packed.contains("<em>Safe caption</em>"));

    // Deeply nested list DoS fails gracefully instead of stack overflowing
    // (rejected either by phantom_json's parser depth cap or phantom_lexical's depth cap)
    let mut deep = String::from(r#"{"type":"listitem","children":[{"type":"text","text":"leaf","format":0}]}"#);
    for _ in 0..80 {
        deep = format!(r#"{{"type":"list","tag":"ul","children":[{{"type":"listitem","children":[{deep}]}}]}}"#);
    }
    let doc = format!(r#"{{"root":{{"type":"root","children":[{deep}]}}}}"#);
    let res = render_lexical_full(&doc, "https://spooky.sh");
    assert!(
        res.contains("maximum nesting depth exceeded") || res.contains("invalid JSON"),
        "expected depth/parser rejection, got: {res}"
    );
}
