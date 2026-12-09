use phantom_markdown::render_markdown;

#[test]
fn markdown_blocks_entity_and_control_char_obfuscated_javascript_links() {
    let payloads = [
        "[click](javascript:alert(1))",
        "[click](JAVASCRIPT:alert(1))",
        "[click](&#106;avascript:alert(1))",
        "[click](&#x6a;avascript:alert(1))",
        "[click](java&#x09;script:alert(1))",
        "[click](java&Tab;script:alert(1))",
        "[click](vbscript:msgbox(1))",
        "[click](data:text/html,<script>alert(1)</script>)",
        "[click](data:image/svg+xml,<svg onload=alert(1)>)",
        "![img](javascript:alert(1))",
        "![img](&#106;avascript:alert(1))",
        "[ref][1]\n\n[1]: &#106;avascript:alert(1)",
        "<javascript:alert(1)>",
    ];

    for md in payloads {
        let html = render_markdown(md);
        let lower = html.to_ascii_lowercase();
        assert!(
            !lower.contains("href=") && !lower.contains("src="),
            "dangerous markdown URL should not emit href/src for {md:?}; got: {html}"
        );
    }

    // Legitimate URLs remain intact
    let safe = render_markdown("[Spooky](https://spooky.sh/docs?a=1&b=2)");
    assert!(safe.contains(r#"<a href="https://spooky.sh/docs?a=1&b=2">Spooky</a>"#));
}
