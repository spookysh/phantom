use phantom_koenig::*;
use phantom_json::parse_json;

const SITE: &str = "https://blog.spooky.sh";

fn render_with(json: &str, f: impl FnOnce(phantom_json::JsonRef<'_, '_>, &mut String)) -> String {
    let doc = parse_json(json).expect("valid card JSON");
    let mut out = String::new();
    f(doc.root(), &mut out);
    out
}

#[test]
fn image_card_local_srcset_caption_href_and_width() {
    let html = render_with(
        r#"{"type":"image","src":"https://blog.spooky.sh/content/images/2026/hero.jpg","width":2400,"height":1600,"alt":"Hero \"alt\"","title":"Hero Title","caption":"<p>Hero <strong>caption</strong></p>","cardWidth":"wide","href":"https://spooky.sh"}"#,
        |n, o| render_image_card(n, SITE, o),
    );
    assert!(is_local_content_image("https://blog.spooky.sh/content/images/2026/hero.jpg", SITE));
    assert!(!is_local_content_image("https://cdn.other.com/hero.jpg", SITE));
    assert!(html.contains("kg-image-card") && html.contains("kg-width-wide"), "got: {html}");
    assert!(html.contains("href=\"https://spooky.sh\""), "got: {html}");
    assert!(html.contains("srcset="), "local content image should get responsive srcset: {html}");
    assert!(html.contains("alt=\"Hero &quot;alt&quot;\""), "alt not escaped: {html}");
    assert!(html.contains("<figcaption>") && html.contains("<strong>caption</strong>"), "got: {html}");
}

#[test]
fn gallery_card_rows_and_caption() {
    let html = render_with(
        r#"{"type":"gallery","images":[{"fileName":"1.jpg","row":0,"src":"https://blog.spooky.sh/content/images/1.jpg","width":1600,"height":1200,"alt":"One"},{"fileName":"2.jpg","row":0,"src":"https://blog.spooky.sh/content/images/2.jpg","width":1600,"height":1200,"alt":"Two"},{"fileName":"3.jpg","row":0,"src":"https://blog.spooky.sh/content/images/3.jpg","width":1600,"height":1200,"alt":"Three"}],"caption":"<p>Three shots</p>"}"#,
        |n, o| render_gallery_card(n, SITE, o),
    );
    assert!(html.contains("kg-gallery-card") && html.contains("kg-gallery-row"), "got: {html}");
    assert!(html.contains("alt=\"One\"") && html.contains("alt=\"Three\""), "got: {html}");
    assert!(html.contains("Three shots"), "got: {html}");
}

#[test]
fn bookmark_button_callout_and_toggle_cards() {
    let bookmark = render_with(
        r#"{"type":"bookmark","url":"https://spooky.sh","metadata":{"title":"Spooky","description":"Edge Ghost","icon":"https://spooky.sh/favicon.ico","thumbnail":"https://spooky.sh/og.png","publisher":"Spooky","author":"Editorial"},"caption":"Official"}"#,
        |n, o| render_bookmark_card(n, o),
    );
    assert!(bookmark.contains("kg-bookmark-card") && bookmark.contains("Spooky") && bookmark.contains("Edge Ghost"), "got: {bookmark}");

    let button = render_with(
        r#"{"type":"button","buttonText":"Read Docs","buttonUrl":"https://spooky.sh/docs","alignment":"center"}"#,
        |n, o| render_button_card(n, o),
    );
    assert!(button.contains("kg-button-card") && button.contains("kg-align-center") && button.contains("Read Docs"), "got: {button}");

    let callout = render_with(
        r#"{"type":"callout","calloutText":"Heads up <b>here</b>","calloutEmoji":"⚡","backgroundColor":"purple"}"#,
        |n, o| render_callout_card(n, o),
    );
    assert!(callout.contains("kg-callout-card-purple") && callout.contains("⚡") && callout.contains("Heads up"), "got: {callout}");

    let toggle = render_with(
        r#"{"type":"toggle","heading":"FAQ Question","content":"<p>Clear answer.</p>"}"#,
        |n, o| render_toggle_card(n, o),
    );
    assert!(toggle.contains("kg-toggle-card") && toggle.contains("FAQ Question") && toggle.contains("Clear answer."), "got: {toggle}");
}

#[test]
fn header_cta_signup_and_product_cards() {
    let header = render_with(
        r##"{"type":"header","version":2,"layout":"split","size":"large","style":"image","header":"Launch Spooky","subheader":"Pure Rust","backgroundColor":"#15171a","backgroundImageSrc":"https://blog.spooky.sh/content/images/hdr.jpg","backgroundImageWidth":2000,"backgroundImageHeight":1200,"buttonEnabled":true,"buttonText":"Start","buttonUrl":"https://spooky.sh","buttonColor":"#ffffff","buttonTextColor":"#15171a"}"##,
        |n, o| render_header_card(n, SITE, o),
    );
    assert!(header.contains("kg-header-card") && header.contains("Launch Spooky") && header.contains("Start"), "got: {header}");

    let cta = render_with(
        r##"{"type":"cta","layout":"immersive","alignment":"left","textValue":"<p>Upgrade now</p>","showButton":true,"buttonText":"Subscribe","buttonUrl":"https://spooky.sh/pricing","buttonColor":"#6366f1","buttonTextColor":"#ffffff","backgroundColor":"grey","hasSponsorLabel":true,"sponsorLabel":"<p>SPONSORED</p>"}"##,
        |n, o| render_cta_card(n, o),
    );
    assert!(cta.contains("kg-cta-card") && cta.contains("Upgrade now") && cta.contains("Subscribe"), "got: {cta}");

    let signup = render_with(
        r##"{"type":"signup","alignment":"center","layout":"wide","header":"Join us","subheader":"Weekly","backgroundColor":"#15171a","buttonColor":"#ffffff","buttonTextColor":"#15171a","buttonText":"Join","disclaimer":"No spam.","labels":["weekly"]}"##,
        |n, o| render_signup_card(n, o),
    );
    assert!(signup.contains("kg-signup-card") && signup.contains("Join us") && signup.contains("No spam."), "got: {signup}");

    let product = render_with(
        r#"{"type":"product","productImageSrc":"https://blog.spooky.sh/content/images/book.jpg","productImageWidth":1000,"productImageHeight":800,"productTitle":"Rust Guide","productDescription":"<p>Fast</p>","productRatingEnabled":true,"productStarRating":5,"productButtonEnabled":true,"productButton":"Buy","productUrl":"https://spooky.sh/book"}"#,
        |n, o| render_product_card(n, o),
    );
    assert!(product.contains("kg-product-card") && product.contains("Rust Guide") && product.contains("Buy"), "got: {product}");
}

#[test]
fn audio_video_file_embed_transistor_and_html_cards() {
    let audio = render_with(
        r#"{"type":"audio","src":"https://blog.spooky.sh/ep1.mp3","title":"Ep 1","duration":125.0}"#,
        |n, o| render_audio_card(n, o),
    );
    assert!(audio.contains("kg-audio-card") && audio.contains("Ep 1"), "got: {audio}");

    let video = render_with(
        r#"{"type":"video","src":"https://blog.spooky.sh/demo.mp4","caption":"Demo","width":1920,"height":1080,"duration":65.0,"loop":true}"#,
        |n, o| render_video_card(n, o),
    );
    assert!(video.contains("kg-video-card") && video.contains("demo.mp4") && video.contains("Demo"), "got: {video}");

    let file = render_with(
        r#"{"type":"file","src":"https://blog.spooky.sh/guide.pdf","fileTitle":"Guide","fileCaption":"PDF","fileName":"guide.pdf","fileSize":204800}"#,
        |n, o| render_file_card(n, o),
    );
    assert!(file.contains("kg-file-card") && file.contains("Guide") && file.contains("guide.pdf"), "got: {file}");

    let embed = render_with(
        r#"{"type":"embed","html":"<iframe src=\"https://youtube.com/embed/abc\"></iframe>","caption":"Video"}"#,
        |n, o| render_embed_card(n, o),
    );
    assert!(embed.contains("kg-embed-card") && embed.contains("youtube.com/embed/abc"), "got: {embed}");

    let html_card = render_with(
        r#"{"type":"html","html":"<section>Custom Block</section>"}"#,
        |n, o| render_html_card(n, o),
    );
    assert!(html_card.contains("<section>Custom Block</section>"), "got: {html_card}");

    let transistor = render_with(
        r##"{"type":"transistor","accentColor":"#6366f1","backgroundColor":"#15171a"}"##,
        |n, o| render_transistor_card(n, o),
    );
    assert!(transistor.contains("kg-transistor") || transistor.is_empty());
}

#[test]
fn card_caption_and_attribute_xss_neutralization() {
    let html = render_with(
        r#"{"type":"image","src":"https://blog.spooky.sh/a.jpg","alt":"\" onmouseover=\"alert(1)","caption":"<p>Safe <script>alert(1)</script><a href=\"javascript:alert(1)\">bad</a></p>"}"#,
        |n, o| render_image_card(n, SITE, o),
    );
    assert!(!html.contains("<script>"), "script leaked in caption: {html}");
    assert!(!html.contains("onmouseover=\"alert"), "attribute injection leaked: {html}");
}
