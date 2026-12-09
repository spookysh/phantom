use phantom_html::{is_dangerous_url, sanitize_caption_html, sanitize_sandbox_html};

#[test]
fn dangerous_url_detection_blocks_entity_and_control_char_obfuscation() {
    let bad_urls = [
        "javascript:alert(1)",
        "JAVASCRIPT:alert(1)",
        "java\tscript:alert(1)",
        "java\nscript:alert(1)",
        "\x01javascript:alert(1)",
        "&#106;avascript:alert(1)",
        "&#x6A;avascript:alert(1)",
        "java&#x09;script:alert(1)",
        "javascript&colon;alert(1)",
        "vbscript:msgbox(1)",
        "file:///etc/passwd",
        "blob:https://example.com/uuid",
        "data:text/html,<script>alert(1)</script>",
        "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
        "data:image/svg+xml,<svg onload=alert(1)>",
    ];
    for url in bad_urls {
        assert!(is_dangerous_url(url), "expected dangerous URL to be blocked: {url:?}");
    }

    let safe_urls = [
        "https://blog.spooky.sh/hello/",
        "http://localhost:2368/post/",
        "/content/images/photo.webp",
        "#section-1",
        "mailto:ops@spooky.sh",
        "data:image/png;base64,iVBORw0KGgo=",
        "data:image/webp;base64,UklGRg==",
    ];
    for url in safe_urls {
        assert!(!is_dangerous_url(url), "expected safe URL to be allowed: {url:?}");
    }
}

#[test]
fn sanitize_sandbox_html_blocks_mxss_rawtext_and_css_escape_bypasses() {
    // Classic mXSS via HTML5 rawtext elements (`<noembed>`, `<xmp>`, `<title>`, `<script>`)
    let mxss_cases = [
        r#"<noembed><img title="</noembed><img src=x onerror=alert(1)>"></noembed>"#,
        r#"<xmp><a title="</xmp><script>alert(1)</script>"></xmp>"#,
        r#"<title><p id="</title><img src=x onerror=alert(1)>"></title>"#,
        r#"<script>var s = "<a title='</script><img src=x onerror=alert(1)>'>";</script>"#,
        r#"<svg><onload="alert(1)"><script>alert(1)</script></svg>"#,
        r#"<math><mtext><img src=x onerror=alert(1)></mtext></math>"#,
    ];
    for payload in mxss_cases {
        let out = sanitize_sandbox_html(payload);
        let lower = out.to_ascii_lowercase();
        assert!(!lower.contains("onerror"), "onerror survived mXSS payload {payload:?}: {out}");
        assert!(!lower.contains("<script"), "<script survived mXSS payload {payload:?}: {out}");
        assert!(!lower.contains("<noembed"), "<noembed survived: {out}");
        assert!(!lower.contains("<xmp"), "<xmp survived: {out}");
    }

    // CSS backslash escape bypasses in inline `style`
    let css_cases = [
        r#"<div style="background: \75 rl(https://evil.test/leak)">hi</div>"#,
        r#"<div style="background: u\72 l(javascript:alert(1))">hi</div>"#,
        r#"<div style="width: ex\70 ression(alert(1))">hi</div>"#,
        r#"<div style="pos\69 tion: fixed; inset: 0">hi</div>"#,
    ];
    for payload in css_cases {
        let out = sanitize_sandbox_html(payload);
        assert!(!out.contains("style="), "dangerous escaped style survived {payload:?}: {out}");
    }

    // `srcset` dangerous scheme rejection
    let srcset_out = sanitize_sandbox_html(r#"<img srcset="data:image/svg+xml,<svg> 1x" src="https://ok.test/a.png">"#);
    assert!(!srcset_out.contains("srcset="), "dangerous srcset survived: {srcset_out}");
    assert!(srcset_out.contains("https://ok.test/a.png"));
}

#[test]
fn sanitize_caption_html_blocks_tab_and_entity_obfuscated_javascript_href() {
    let out = sanitize_caption_html(r#"<a href="java&#x09;script:alert(1)">x</a><a href="java	script:alert(2)">y</a><script>evil()</script>"#);
    let lower = out.to_ascii_lowercase();
    assert!(!lower.contains("javascript"), "javascript URL survived caption sanitizer: {out}");
    assert!(!lower.contains("href="), "dangerous href survived caption sanitizer: {out}");
    assert!(!lower.contains("<script"), "script survived caption sanitizer: {out}");
}
