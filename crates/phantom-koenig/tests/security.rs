use phantom_koenig::{
    render_audio_card, render_bookmark_card, render_button_card, render_callout_card,
    render_cta_card, render_embed_card, render_file_card, render_gallery_card, render_header_card,
    render_image_card, render_product_card, render_signup_card, render_toggle_card,
    render_video_card,
};
use phantom_json::parse_json;

fn render_card(json: &str, f: impl FnOnce(phantom_json::JsonRef<'_, '_>, &mut String)) -> String {
    let doc = parse_json(json).expect("valid json");
    let mut out = String::new();
    f(doc.root(), &mut out);
    out
}

#[test]
fn koenig_blocks_cta_layout_attribute_breakout_and_rich_text_xss() {
    // 1. CTA layout attribute breakout + sponsorLabel & textValue XSS + javascript buttonUrl
    let cta = render_card(
        r#"{
            "type": "call-to-action",
            "layout": "minimal\" onclick=\"alert(1)\" x=\"",
            "textValue": "<p>Buy now</p><script>alert(2)</script><img src=x onerror=alert(3)>",
            "hasSponsorLabel": true,
            "sponsorLabel": "<p>AD<script>alert(4)</script><img src=x onerror=alert(5)></p>",
            "showButton": true,
            "buttonText": "Go",
            "buttonUrl": "javascript:alert(6)",
            "imageUrl": "data:image/svg+xml,<svg onload=alert(7)>"
        }"#,
        render_cta_card,
    );
    let lower = cta.to_ascii_lowercase();
    assert!(!lower.contains("onclick=\"alert"), "CTA layout breakout survived: {cta}");
    assert!(!lower.contains("<script"), "CTA script survived: {cta}");
    assert!(!lower.contains("onerror"), "CTA onerror survived: {cta}");
    assert!(!lower.contains("javascript:"), "CTA javascript URL survived: {cta}");
    assert!(!lower.contains("data:image/svg"), "CTA svg data URL survived: {cta}");

    // 2. Callout clean_dom_callout event handler & javascript href
    let callout = render_card(
        r#"{
            "type": "callout",
            "calloutText": "<a href=\"javascript:alert(1)\" onclick=\"alert(2)\">click</a><b onmouseover=alert(3)>ok</b>"
        }"#,
        render_callout_card,
    );
    let clower = callout.to_ascii_lowercase();
    assert!(!clower.contains("javascript:"), "callout javascript href survived: {callout}");
    assert!(!clower.contains("onclick"), "callout onclick survived: {callout}");
    assert!(!clower.contains("onmouseover"), "callout onmouseover survived: {callout}");
    assert!(callout.contains("<b>ok</b>"));

    // 3. Header v1 & v2, Product, Signup, Toggle, Embed caption XSS
    let header_v1 = render_card(
        r#"{"type":"header","version":1,"style":"image","backgroundImageSrc":"javascript:alert(1)","header":"Hi<script>alert(2)</script>","subheader":"Sub<img src=x onerror=alert(3)>","buttonEnabled":true,"buttonText":"Go","buttonUrl":"vbscript:msgbox(1)"}"#,
        |n, o| render_header_card(n, "https://spooky.sh", o),
    );
    assert!(!header_v1.to_ascii_lowercase().contains("<script"));
    assert!(!header_v1.to_ascii_lowercase().contains("onerror"));
    assert!(!header_v1.to_ascii_lowercase().contains("javascript:"));
    assert!(!header_v1.to_ascii_lowercase().contains("vbscript:"));

    let header_v2 = render_card(
        r#"{"type":"header","version":2,"header":"Hi<script>alert(1)</script>","subheader":"Sub<img src=x onerror=alert(2)>","buttonEnabled":true,"buttonText":"Go","buttonUrl":"javascript:alert(3)"}"#,
        |n, o| render_header_card(n, "https://spooky.sh", o),
    );
    assert!(!header_v2.to_ascii_lowercase().contains("<script"));
    assert!(!header_v2.to_ascii_lowercase().contains("onerror"));
    assert!(!header_v2.to_ascii_lowercase().contains("javascript:"));

    let product = render_card(
        r#"{"type":"product","productTitle":"Book<img src=x onerror=alert(1)>","productDescription":"<p>Desc</p><script>alert(2)</script>","productButtonEnabled":true,"productButton":"Buy","productUrl":"javascript:alert(3)","productImageSrc":"javascript:alert(4)"}"#,
        render_product_card,
    );
    assert!(!product.to_ascii_lowercase().contains("<script"));
    assert!(!product.to_ascii_lowercase().contains("onerror"));
    assert!(!product.to_ascii_lowercase().contains("javascript:"));

    let signup = render_card(
        r#"{"type":"signup","header":"Join<script>alert(1)</script>","subheader":"Sub<img src=x onerror=alert(2)>","disclaimer":"Terms<svg onload=alert(3)></svg>","backgroundImageSrc":"javascript:alert(4)"}"#,
        render_signup_card,
    );
    assert!(!signup.to_ascii_lowercase().contains("<script"));
    assert!(!signup.to_ascii_lowercase().contains("onerror"));
    assert!(!signup.to_ascii_lowercase().contains("onload="));
    assert!(!signup.to_ascii_lowercase().contains("javascript:"));

    let toggle = render_card(
        r#"{"type":"toggle","heading":"Q<img src=x onerror=alert(1)>","content":"<p>A</p><script>alert(2)</script>"}"#,
        render_toggle_card,
    );
    assert!(!toggle.to_ascii_lowercase().contains("<script"));
    assert!(!toggle.to_ascii_lowercase().contains("onerror"));

    let embed = render_card(
        r#"{"type":"embed","url":"https://youtube.com/watch?v=1","html":"<iframe></iframe>","caption":"<script>alert(1)</script><img src=x onerror=alert(2)><em>ok</em>"}"#,
        render_embed_card,
    );
    assert!(!embed.to_ascii_lowercase().contains("<script"));
    assert!(!embed.to_ascii_lowercase().contains("onerror"));
    assert!(embed.contains("<em>ok</em>"));
}

#[test]
fn koenig_blocks_dangerous_urls_across_media_and_link_cards_and_gallery_oom() {
    assert!(render_card(r#"{"type":"button","buttonText":"Click","buttonUrl":"javascript:alert(1)"}"#, render_button_card).is_empty());
    assert!(render_card(r#"{"type":"bookmark","url":"javascript:alert(1)","metadata":{"title":"t"}}"#, render_bookmark_card).is_empty());
    assert!(render_card(r#"{"type":"file","src":"javascript:alert(1)","fileTitle":"f"}"#, render_file_card).is_empty());
    assert!(render_card(r#"{"type":"audio","src":"javascript:alert(1)","title":"a"}"#, render_audio_card).is_empty());
    assert!(render_card(r#"{"type":"video","src":"javascript:alert(1)"}"#, render_video_card).is_empty());

    let img = render_card(
        r#"{"type":"image","src":"https://cdn.spooky.sh/ok.png","href":"javascript:alert(1)"}"#,
        |n, o| render_image_card(n, "https://spooky.sh", o),
    );
    assert!(img.contains("https://cdn.spooky.sh/ok.png"));
    assert!(!img.contains("javascript:"));

    // Huge gallery row index must NOT OOM-allocate
    let gallery = render_card(
        r#"{"type":"gallery","images":[{"fileName":"a.jpg","src":"https://cdn.spooky.sh/a.jpg","width":800,"height":600,"row":1000000000,"href":"javascript:alert(1)"}]}"#,
        |n, o| render_gallery_card(n, "https://spooky.sh", o),
    );
    assert!(gallery.contains("https://cdn.spooky.sh/a.jpg"));
    assert!(!gallery.contains("javascript:"));
}
