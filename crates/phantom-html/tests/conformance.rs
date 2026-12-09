use phantom_html::*;

#[test]
fn html_escaping_and_uri_encoding() {
    let mut out = String::new();
    escape_html_basic("<a href=\"x\" & 'y'>", &mut out);
    assert_eq!(out, "&lt;a href=&quot;x&quot; &amp; 'y'&gt;");

    out.clear();
    escape_expression("`=` & <tag>", &mut out);
    assert!(out.contains("&lt;tag&gt;") && out.contains("&amp;"), "got: {out}");

    out.clear();
    encode_uri_component("hello world/日本語?a=1&b=2", &mut out);
    assert!(out.contains("hello%20world") && out.contains("%2F"), "got: {out}");
}

#[test]
fn entity_decoding_named_decimal_hex_and_invalid() {
    assert_eq!(decode_html_entities("A &amp; B &lt; C &gt; &quot;D&quot; &#39;E&#x27;"), "A & B < C > \"D\" 'E'");
    assert_eq!(decode_html_entities("dash&mdash;and&nbsp;space"), "dash—and space");
    assert_eq!(decode_html_entities("keep &notanentity; & bare"), "keep &notanentity; & bare");
    assert_eq!(decode_html_strict("1 &lt; 2 &amp;&amp; 3 &gt; 2").as_ref(), "1 < 2 && 3 > 2");
}

#[test]
fn plaintext_and_reading_minutes_strip_noise_and_count_cjk_plus_images() {
    let html = "<style>.a{color:red}</style><script>alert(1)</script><!-- comment --><p>Hello &amp; welcome to <strong>Spooky</strong>.</p><p>日本語のテスト記事です。</p><img src=\"a.jpg\"><img src=\"b.jpg\">";
    let pt = html_to_plaintext(html);
    assert!(pt.contains("Hello & welcome to Spooky."), "got: {pt}");
    assert!(pt.contains("日本語のテスト記事です。"), "got: {pt}");
    assert!(!pt.contains("alert(1)") && !pt.contains("color:red") && !pt.contains("comment"), "noise leaked: {pt}");

    let (fused_pt, fused_rt) = plaintext_and_reading_minutes(html, 1);
    assert_eq!(fused_pt, pt);
    assert_eq!(fused_rt, reading_minutes(html, 1));
    assert!(fused_rt >= 1);
}

#[test]
fn sanitize_caption_and_sandbox_html_block_xss() {
    let cap = sanitize_caption_html(
        r#"Photo by <a href="https://spooky.sh" onclick="alert(1)"><strong>Spooky</strong></a><script>evil()</script><img src=x onerror=alert(1)>"#,
    );
    assert!(cap.contains("<strong>Spooky</strong>"), "safe tag stripped: {cap}");
    assert!(cap.contains("https://spooky.sh"), "safe href stripped: {cap}");
    assert!(!cap.contains("<script>") && !cap.contains("evil()") && !cap.contains("onclick") && !cap.contains("onerror"), "XSS survived caption sanitizer: {cap}");

    let sandbox = sanitize_sandbox_html(
        r#"<div onclick="steal()"><h2>Title</h2><script>pwn()</script><iframe src="https://evil.com"></iframe><a href="javascript:alert(1)">click</a><p>Safe text</p></div>"#,
    );
    assert!(sandbox.contains("Safe text") && sandbox.contains("Title"), "got: {sandbox}");
    assert!(!sandbox.contains("<script>") && !sandbox.contains("pwn()"), "script survived: {sandbox}");
    assert!(!sandbox.contains("<iframe"), "iframe survived: {sandbox}");
    assert!(!sandbox.contains("onclick"), "event handler survived: {sandbox}");
    assert!(!sandbox.contains("javascript:"), "javascript: URI survived: {sandbox}");
}

#[test]
fn downsize_html_preserves_balanced_tags() {
    let html = "<p>One <strong>two three four five</strong> six seven eight nine ten.</p>";
    let by_words = downsize_html(html, 4, 0);
    assert!(by_words.contains("One") && by_words.contains("four"), "got: {by_words}");
    assert!(by_words.contains("</strong>") && by_words.contains("</p>"), "unclosed tags after downsize: {by_words}");
    assert!(!by_words.contains("ten"), "did not truncate: {by_words}");

    let by_chars = downsize_html(html, 0, 15);
    assert!(by_chars.contains("</p>"), "unclosed <p>: {by_chars}");
}

#[test]
fn slugify_ascii_punctuation_and_unicode() {
    let mut tmp = String::new();
    let mut out = String::new();
    kg_slugify("Why Spooky Is #1 (2026)!", &mut tmp, &mut out);
    assert_eq!(out, "why-spooky-is-1-2026");

    out.clear();
    node_slugify("Café & Crème — Résumé", &mut out);
    assert!(!out.is_empty() && !out.contains(' '), "got: {out}");
}

#[test]
fn directives_and_search_document_extraction() {
    let html = r#"<h2 id="intro">Intro</h2><p>Fast edge publishing for Ghost.</p><!-- spooky:contact-form id="sales" -->"#;
    let directives = scan_spooky_directives(html);
    assert!(directives.contains("contact-form") || directives.starts_with('['), "got: {directives}");

    let search_doc = extract_search_document(html);
    assert!(search_doc.contains("Intro") && search_doc.contains("Fast edge publishing"), "got: {search_doc}");
}
