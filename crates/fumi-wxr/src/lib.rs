//! Streaming, zero-DOM WordPress WXR 1.2 XML parser (`crates/wp-wxr`).
//!
//! Uses `spooky-simd::find_byte` for single-pass scanning with zero external crates:
//! - Handles `<![CDATA[...]]>` and XML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, `&#...;`).
//! - Extracts channel info, `wp:author`, `wp:category`, `wp:tag`, `wp:term`, `<item>` + `wp:postmeta` + `wp:comment`.
//! - Auto-detects & maps Yoast SEO (`_yoast_wpseo_*`), RankMath (`rank_math_*`), and AIOSEO (`_aioseo_*`).
//! - Auto-reconstructs classic ACF postmeta pairs (`name` + `_name = field_*`) including repeater rows (`name_0_sub`).
//! - Collects deduplicated remote media URLs (`wp:attachment_url`, inline `<img src>`, and OG image URLs).

use spooky_json::{push_json_i64, push_json_str, push_json_u64};
use spooky_simd::find_byte;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
struct WxrAuthor {
    id: i64,
    login: String,
    email: String,
    display_name: String,
    first_name: String,
    last_name: String,
}

#[derive(Default)]
struct WxrCategory {
    term_id: i64,
    slug: String,
    parent: String,
    name: String,
    description: String,
}

#[derive(Default)]
struct WxrTag {
    term_id: i64,
    slug: String,
    name: String,
    description: String,
}

#[derive(Default)]
struct WxrTerm {
    term_id: i64,
    taxonomy: String,
    slug: String,
    parent: String,
    name: String,
    description: String,
}

struct WxrItemTerm {
    taxonomy: String,
    slug: String,
    name: String,
}

#[derive(Default)]
struct WxrComment {
    id: i64,
    author: String,
    author_email: String,
    author_url: String,
    date: String,
    date_gmt: String,
    content: String,
    approved: String,
    comment_type: String,
    parent_id: i64,
    user_id: i64,
}

#[derive(Default)]
struct WxrSeo {
    source: &'static str, // "yoast" | "rankmath" | "aioseo" | ""
    seo_title: Option<String>,
    seo_description: Option<String>,
    og_image: Option<String>,
    canonical_url: Option<String>,
    noindex: bool,
}

impl WxrSeo {
    fn has_any(&self) -> bool {
        self.seo_title.is_some()
            || self.seo_description.is_some()
            || self.og_image.is_some()
            || self.canonical_url.is_some()
            || self.noindex
    }
}

enum AcfExtractedValue {
    Scalar(String),
    Repeater(Vec<BTreeMap<String, String>>),
}

#[derive(Default)]
struct WxrItem {
    id: i64,
    title: String,
    link: String,
    creator: String,
    content: String,
    excerpt: String,
    date: String,
    date_gmt: String,
    modified: String,
    modified_gmt: String,
    comment_status: String,
    ping_status: String,
    slug: String,
    status: String,
    parent_id: i64,
    menu_order: i64,
    post_type: String,
    password: String,
    sticky: bool,
    attachment_url: String,
    terms: Vec<WxrItemTerm>,
    postmeta: Vec<(String, String)>,
    comments: Vec<WxrComment>,
}

fn decode_xml_entities(raw: &str) -> String {
    if !raw.contains('&') {
        return String::from(raw);
    }
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < bytes.len() {
        let Some(rel) = find_byte(&bytes[i..], b'&') else {
            out.push_str(&raw[i..]);
            break;
        };
        out.push_str(&raw[i..i + rel]);
        i += rel;
        let Some(semi_rel) = find_byte(&bytes[i..], b';') else {
            out.push('&');
            i += 1;
            continue;
        };
        if semi_rel > 12 {
            out.push('&');
            i += 1;
            continue;
        }
        let ent = &raw[i + 1..i + semi_rel];
        let decoded: Option<char> = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            s if s.starts_with("#x") || s.starts_with("#X") => {
                u32::from_str_radix(&s[2..], 16).ok().and_then(char::from_u32)
            }
            s if s.starts_with('#') => s[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        if let Some(ch) = decoded {
            out.push(ch);
            i += semi_rel + 1;
        } else {
            out.push('&');
            i += 1;
        }
    }
    out
}

/// Reads inner text of an XML element starting at `pos` (just after `>`), up to `</tag_name>`.
/// Handles `<![CDATA[...]]>` segments cleanly without allocating intermediate DOM nodes.
fn read_element_text(src: &str, pos: &mut usize, close_tag: &str) -> String {
    let bytes = src.as_bytes();
    let start = *pos;
    let mut out = String::new();
    let mut has_cdata = false;

    while *pos < bytes.len() {
        let Some(rel) = find_byte(&bytes[*pos..], b'<') else {
            if has_cdata {
                out.push_str(&decode_xml_entities(&src[*pos..]));
            } else {
                out = decode_xml_entities(&src[start..]);
            }
            *pos = bytes.len();
            return out;
        };
        let lt = *pos + rel;
        let rest = &src[lt..];

        if rest.starts_with("<![CDATA[") {
            if !has_cdata && lt > start {
                out.push_str(&decode_xml_entities(&src[start..lt]));
            } else if has_cdata && lt > *pos {
                out.push_str(&decode_xml_entities(&src[*pos..lt]));
            }
            has_cdata = true;
            let cdata_start = lt + 9;
            if let Some(end_rel) = src[cdata_start..].find("]]>") {
                out.push_str(&src[cdata_start..cdata_start + end_rel]);
                *pos = cdata_start + end_rel + 3;
                continue;
            } else {
                out.push_str(&src[cdata_start..]);
                *pos = bytes.len();
                return out;
            }
        }

        if rest.starts_with("</") {
            if let Some(gt_rel) = find_byte(&bytes[lt + 2..], b'>') {
                let name = src[lt + 2..lt + 2 + gt_rel].trim();
                if name == close_tag {
                    if !has_cdata {
                        let slice = &src[start..lt];
                        *pos = lt + 2 + gt_rel + 1;
                        return decode_xml_entities(slice);
                    }
                    if lt > *pos {
                        out.push_str(&decode_xml_entities(&src[*pos..lt]));
                    }
                    *pos = lt + 2 + gt_rel + 1;
                    return out;
                }
            }
        }

        // Literal `<` inside text or nested unknown tag — advance past `<`
        if has_cdata {
            out.push_str(&decode_xml_entities(&src[*pos..lt + 1]));
        }
        *pos = lt + 1;
    }

    if !has_cdata {
        decode_xml_entities(&src[start..])
    } else {
        out
    }
}

fn parse_attr(attrs: &str, name: &str) -> String {
    let bytes = attrs.as_bytes();
    let needle = name.as_bytes();
    let mut i = 0;
    while i + needle.len() + 2 < bytes.len() {
        if bytes[i..].starts_with(needle)
            && (i == 0 || bytes[i - 1].is_ascii_whitespace())
        {
            let mut j = i + needle.len();
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'=' {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                    let quote = bytes[j];
                    j += 1;
                    let val_start = j;
                    if let Some(end_rel) = find_byte(&bytes[val_start..], quote) {
                        return decode_xml_entities(&attrs[val_start..val_start + end_rel]);
                    }
                }
            }
        }
        i += 1;
    }
    String::new()
}

/// Advances to the next `<...>` tag starting at `*pos`, returning `(is_close, self_closing, tag_name, raw_attrs)`.
fn next_tag<'a>(src: &'a str, pos: &mut usize) -> Option<(bool, bool, &'a str, &'a str)> {
    let bytes = src.as_bytes();
    while *pos < bytes.len() {
        let rel = find_byte(&bytes[*pos..], b'<')?;
        let lt = *pos + rel;
        let rest = &src[lt..];

        // Skip comments <!-- ... -->
        if rest.starts_with("<!--") {
            if let Some(end) = rest.find("-->") {
                *pos = lt + end + 3;
                continue;
            }
            *pos = bytes.len();
            return None;
        }
        // Skip processing instructions <? ... ?>
        if rest.starts_with("<?") {
            if let Some(end) = rest.find("?>") {
                *pos = lt + end + 2;
                continue;
            }
            *pos = bytes.len();
            return None;
        }
        // Skip stray CDATA outside element
        if rest.starts_with("<![CDATA[") {
            if let Some(end) = rest.find("]]>") {
                *pos = lt + end + 3;
                continue;
            }
            *pos = bytes.len();
            return None;
        }
        // Skip DOCTYPE
        if rest.starts_with("<!") {
            let gt = find_byte(&bytes[lt..], b'>')?;
            *pos = lt + gt + 1;
            continue;
        }

        let gt = find_byte(&bytes[lt + 1..], b'>')?;
        let inside = &src[lt + 1..lt + 1 + gt];
        *pos = lt + 1 + gt + 1;

        let trimmed = inside.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(stripped) = trimmed.strip_prefix('/') {
            let name = stripped.split_ascii_whitespace().next().unwrap_or("");
            return Some((true, false, name, ""));
        }
        let (content, self_closing) = match trimmed.strip_suffix('/') {
            Some(s) => (s.trim_end(), true),
            None => (trimmed, false),
        };
        let mut split_at = content.len();
        for (idx, b) in content.bytes().enumerate() {
            if b.is_ascii_whitespace() {
                split_at = idx;
                break;
            }
        }
        let name = &content[..split_at];
        let attrs = &content[split_at..];
        return Some((false, self_closing, name, attrs));
    }
    None
}

fn parse_author(src: &str, pos: &mut usize) -> WxrAuthor {
    let mut a = WxrAuthor::default();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:author" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        let val = read_element_text(src, pos, name);
        match name {
            "wp:author_id" => a.id = val.trim().parse().unwrap_or(0),
            "wp:author_login" => a.login = val,
            "wp:author_email" => a.email = val,
            "wp:author_display_name" => a.display_name = val,
            "wp:author_first_name" => a.first_name = val,
            "wp:author_last_name" => a.last_name = val,
            _ => {}
        }
    }
    a
}

fn parse_category(src: &str, pos: &mut usize) -> WxrCategory {
    let mut c = WxrCategory::default();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:category" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        let val = read_element_text(src, pos, name);
        match name {
            "wp:term_id" => c.term_id = val.trim().parse().unwrap_or(0),
            "wp:category_nicename" => c.slug = val,
            "wp:category_parent" => c.parent = val,
            "wp:cat_name" => c.name = val,
            "wp:category_description" => c.description = val,
            _ => {}
        }
    }
    c
}

fn parse_tag(src: &str, pos: &mut usize) -> WxrTag {
    let mut t = WxrTag::default();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:tag" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        let val = read_element_text(src, pos, name);
        match name {
            "wp:term_id" => t.term_id = val.trim().parse().unwrap_or(0),
            "wp:tag_slug" => t.slug = val,
            "wp:tag_name" => t.name = val,
            "wp:tag_description" => t.description = val,
            _ => {}
        }
    }
    t
}

fn parse_term(src: &str, pos: &mut usize) -> WxrTerm {
    let mut t = WxrTerm::default();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:term" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        let val = read_element_text(src, pos, name);
        match name {
            "wp:term_id" => t.term_id = val.trim().parse().unwrap_or(0),
            "wp:term_taxonomy" => t.taxonomy = val,
            "wp:term_slug" => t.slug = val,
            "wp:term_parent" => t.parent = val,
            "wp:term_name" => t.name = val,
            "wp:term_description" => t.description = val,
            _ => {}
        }
    }
    t
}

fn parse_postmeta(src: &str, pos: &mut usize) -> Option<(String, String)> {
    let mut key = String::new();
    let mut val = String::new();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:postmeta" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        let text = read_element_text(src, pos, name);
        match name {
            "wp:meta_key" => key = text,
            "wp:meta_value" => val = text,
            _ => {}
        }
    }
    if key.is_empty() { None } else { Some((key, val)) }
}

fn parse_comment(src: &str, pos: &mut usize) -> WxrComment {
    let mut c = WxrComment::default();
    while let Some((is_close, self_closing, name, _)) = next_tag(src, pos) {
        if is_close && name == "wp:comment" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        if name == "wp:commentmeta" {
            // Drain commentmeta container
            while let Some((ic, _, nm, _)) = next_tag(src, pos) {
                if ic && nm == "wp:commentmeta" {
                    break;
                }
            }
            continue;
        }
        let val = read_element_text(src, pos, name);
        match name {
            "wp:comment_id" => c.id = val.trim().parse().unwrap_or(0),
            "wp:comment_author" => c.author = val,
            "wp:comment_author_email" => c.author_email = val,
            "wp:comment_author_url" => c.author_url = val,
            "wp:comment_date" => c.date = val,
            "wp:comment_date_gmt" => c.date_gmt = val,
            "wp:comment_content" => c.content = val,
            "wp:comment_approved" => c.approved = val,
            "wp:comment_type" => c.comment_type = val,
            "wp:comment_parent" => c.parent_id = val.trim().parse().unwrap_or(0),
            "wp:comment_user_id" => c.user_id = val.trim().parse().unwrap_or(0),
            _ => {}
        }
    }
    c
}

fn parse_item(src: &str, pos: &mut usize) -> WxrItem {
    let mut item = WxrItem::default();
    while let Some((is_close, self_closing, name, attrs)) = next_tag(src, pos) {
        if is_close && name == "item" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        match name {
            "wp:postmeta" => {
                if let Some(kv) = parse_postmeta(src, pos) {
                    item.postmeta.push(kv);
                }
            }
            "wp:comment" => {
                item.comments.push(parse_comment(src, pos));
            }
            "category" => {
                let taxonomy = parse_attr(attrs, "domain");
                let slug = parse_attr(attrs, "nicename");
                let label = read_element_text(src, pos, "category");
                if !taxonomy.is_empty() && !slug.is_empty() {
                    item.terms.push(WxrItemTerm {
                        taxonomy,
                        slug,
                        name: label,
                    });
                }
            }
            _ => {
                let val = read_element_text(src, pos, name);
                match name {
                    "title" => item.title = val,
                    "link" => item.link = val,
                    "dc:creator" => item.creator = val,
                    "content:encoded" => item.content = val,
                    "excerpt:encoded" => item.excerpt = val,
                    "wp:post_id" => item.id = val.trim().parse().unwrap_or(0),
                    "wp:post_date" => item.date = val,
                    "wp:post_date_gmt" => item.date_gmt = val,
                    "wp:post_modified" => item.modified = val,
                    "wp:post_modified_gmt" => item.modified_gmt = val,
                    "wp:comment_status" => item.comment_status = val,
                    "wp:ping_status" => item.ping_status = val,
                    "wp:post_name" => item.slug = val,
                    "wp:status" => item.status = val,
                    "wp:post_parent" => item.parent_id = val.trim().parse().unwrap_or(0),
                    "wp:menu_order" => item.menu_order = val.trim().parse().unwrap_or(0),
                    "wp:post_type" => item.post_type = val,
                    "wp:post_password" => item.password = val,
                    "wp:is_sticky" => item.sticky = val.trim() == "1",
                    "wp:attachment_url" => item.attachment_url = val,
                    _ => {}
                }
            }
        }
    }
    if item.post_type.is_empty() {
        item.post_type = String::from("post");
    }
    if item.status.is_empty() {
        item.status = String::from("publish");
    }
    if item.comment_status.is_empty() {
        item.comment_status = String::from("open");
    }
    item
}

fn extract_seo(postmeta: &[(String, String)], seen_sources: &mut u8) -> WxrSeo {
    let mut seo = WxrSeo::default();
    let non_empty = |v: &str| {
        let t = v.trim();
        if t.is_empty() { None } else { Some(String::from(t)) }
    };

    for (k, v) in postmeta {
        match k.as_str() {
            // Yoast SEO
            "_yoast_wpseo_title" => {
                if let Some(s) = non_empty(v) {
                    seo.seo_title = Some(s);
                    seo.source = "yoast";
                    *seen_sources |= 1;
                }
            }
            "_yoast_wpseo_metadesc" => {
                if let Some(s) = non_empty(v) {
                    seo.seo_description = Some(s);
                    seo.source = "yoast";
                    *seen_sources |= 1;
                }
            }
            "_yoast_wpseo_opengraph-image" | "_yoast_wpseo_twitter-image" => {
                if seo.og_image.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.og_image = Some(s);
                        seo.source = "yoast";
                        *seen_sources |= 1;
                    }
                }
            }
            "_yoast_wpseo_canonical" => {
                if let Some(s) = non_empty(v) {
                    seo.canonical_url = Some(s);
                    seo.source = "yoast";
                    *seen_sources |= 1;
                }
            }
            "_yoast_wpseo_meta-robots-noindex" => {
                if v.trim() == "1" {
                    seo.noindex = true;
                    seo.source = "yoast";
                    *seen_sources |= 1;
                }
            }
            // RankMath
            "rank_math_title" => {
                if seo.seo_title.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.seo_title = Some(s);
                        seo.source = "rankmath";
                        *seen_sources |= 2;
                    }
                }
            }
            "rank_math_description" => {
                if seo.seo_description.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.seo_description = Some(s);
                        seo.source = "rankmath";
                        *seen_sources |= 2;
                    }
                }
            }
            "rank_math_facebook_image" | "rank_math_twitter_image" => {
                if seo.og_image.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.og_image = Some(s);
                        seo.source = "rankmath";
                        *seen_sources |= 2;
                    }
                }
            }
            "rank_math_canonical_url" => {
                if seo.canonical_url.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.canonical_url = Some(s);
                        seo.source = "rankmath";
                        *seen_sources |= 2;
                    }
                }
            }
            "rank_math_robots" => {
                if v.contains("noindex") {
                    seo.noindex = true;
                    seo.source = "rankmath";
                    *seen_sources |= 2;
                }
            }
            // AIOSEO
            "_aioseo_title" => {
                if seo.seo_title.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.seo_title = Some(s);
                        seo.source = "aioseo";
                        *seen_sources |= 4;
                    }
                }
            }
            "_aioseo_description" => {
                if seo.seo_description.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.seo_description = Some(s);
                        seo.source = "aioseo";
                        *seen_sources |= 4;
                    }
                }
            }
            "_aioseo_og_image_custom_url" | "_aioseo_og_image_url" => {
                if seo.og_image.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.og_image = Some(s);
                        seo.source = "aioseo";
                        *seen_sources |= 4;
                    }
                }
            }
            "_aioseo_canonical_url" => {
                if seo.canonical_url.is_none() {
                    if let Some(s) = non_empty(v) {
                        seo.canonical_url = Some(s);
                        seo.source = "aioseo";
                        *seen_sources |= 4;
                    }
                }
            }
            "_aioseo_robots_noindex" => {
                if v.trim() == "1" || v.trim().eq_ignore_ascii_case("true") {
                    seo.noindex = true;
                    seo.source = "aioseo";
                    *seen_sources |= 4;
                }
            }
            _ => {}
        }
    }

    seo
}

/// Reconstructs classic WordPress ACF postmeta pairs (`field` + `_field = field_*`),
/// automatically grouping indexed repeater keys (`<name>_<idx>_<subField>`) into arrays of row objects.
fn extract_acf(postmeta: &[(String, String)]) -> BTreeMap<String, AcfExtractedValue> {
    let mut meta_map: BTreeMap<&str, &str> = BTreeMap::new();
    let mut acf_keys: Vec<&str> = Vec::new();

    for (k, v) in postmeta {
        meta_map.insert(k.as_str(), v.as_str());
    }
    for (k, v) in postmeta {
        if let Some(field_name) = k.strip_prefix('_') {
            if !field_name.is_empty() && v.starts_with("field_") && meta_map.contains_key(field_name) {
                acf_keys.push(field_name);
            }
        }
    }

    if acf_keys.is_empty() {
        return BTreeMap::new();
    }

    let mut result: BTreeMap<String, AcfExtractedValue> = BTreeMap::new();
    let mut consumed: BTreeSet<&str> = BTreeSet::new();

    // First detect repeater parents (`name` has non-negative integer count N and at least one `name_0_*` key exists)
    for &key in &acf_keys {
        if consumed.contains(key) {
            continue;
        }
        let val = meta_map.get(key).copied().unwrap_or("");
        if let Ok(count) = val.trim().parse::<usize>() {
            if count > 0 && count <= 500 {
                let prefix = format!("{key}_");
                let mut rows: Vec<BTreeMap<String, String>> = vec![BTreeMap::new(); count];
                let mut matched_sub = false;

                for &cand in &acf_keys {
                    if let Some(rest) = cand.strip_prefix(&prefix) {
                        if let Some(us) = rest.find('_') {
                            if let Ok(idx) = rest[..us].parse::<usize>() {
                                let sub_name = &rest[us + 1..];
                                if idx < count && !sub_name.is_empty() {
                                    let sub_val = meta_map.get(cand).copied().unwrap_or("");
                                    rows[idx].insert(String::from(sub_name), String::from(sub_val));
                                    consumed.insert(cand);
                                    matched_sub = true;
                                }
                            }
                        }
                    }
                }

                if matched_sub {
                    consumed.insert(key);
                    result.insert(String::from(key), AcfExtractedValue::Repeater(rows));
                }
            }
        }
    }

    // Remaining non-repeater ACF scalar fields
    for &key in &acf_keys {
        if consumed.contains(key) {
            continue;
        }
        let val = meta_map.get(key).copied().unwrap_or("");
        result.insert(String::from(key), AcfExtractedValue::Scalar(String::from(val)));
    }

    result
}

/// Scans inline `<img ... src="http(s)://...">` URLs without regex.
fn collect_inline_img_urls(html: &str, urls: &mut BTreeSet<String>) {
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let Some(rel) = find_byte(&bytes[i..], b'<') else {
            break;
        };
        let lt = i + rel;
        if lt + 5 < bytes.len()
            && bytes[lt + 1].eq_ignore_ascii_case(&b'i')
            && bytes[lt + 2].eq_ignore_ascii_case(&b'm')
            && bytes[lt + 3].eq_ignore_ascii_case(&b'g')
            && bytes[lt + 4].is_ascii_whitespace()
        {
            if let Some(gt_rel) = find_byte(&bytes[lt + 4..], b'>') {
                let attrs = &html[lt + 4..lt + 4 + gt_rel];
                let src = parse_attr(attrs, "src");
                let lower = src.to_ascii_lowercase();
                if lower.starts_with("http://") || lower.starts_with("https://") {
                    urls.insert(src);
                }
                i = lt + 4 + gt_rel + 1;
                continue;
            }
        }
        i = lt + 1;
    }
}

/// Parses a WordPress WXR 1.2 XML export into a structured JSON document string.
pub fn parse_wxr_json(xml: &str) -> Result<String, String> {
    if xml.trim().is_empty() {
        return Err(String::from("Empty WXR XML input"));
    }

    let mut pos = 0usize;
    let mut in_channel = false;

    let mut site_title = String::new();
    let mut site_url = String::new();
    let mut base_site_url = String::new();
    let mut base_blog_url = String::new();
    let mut wxr_version = String::from("1.2");

    let mut authors: Vec<WxrAuthor> = Vec::new();
    let mut categories: Vec<WxrCategory> = Vec::new();
    let mut tags: Vec<WxrTag> = Vec::new();
    let mut terms: Vec<WxrTerm> = Vec::new();
    let mut items: Vec<WxrItem> = Vec::new();

    while let Some((is_close, self_closing, name, _attrs)) = next_tag(xml, &mut pos) {
        if !in_channel {
            if !is_close && !self_closing && name == "channel" {
                in_channel = true;
            }
            continue;
        }
        if is_close && name == "channel" {
            break;
        }
        if is_close || self_closing {
            continue;
        }
        match name {
            "wp:author" => authors.push(parse_author(xml, &mut pos)),
            "wp:category" => categories.push(parse_category(xml, &mut pos)),
            "wp:tag" => tags.push(parse_tag(xml, &mut pos)),
            "wp:term" => terms.push(parse_term(xml, &mut pos)),
            "item" => items.push(parse_item(xml, &mut pos)),
            "title" => site_title = read_element_text(xml, &mut pos, "title"),
            "link" => site_url = read_element_text(xml, &mut pos, "link"),
            "wp:base_site_url" => base_site_url = read_element_text(xml, &mut pos, "wp:base_site_url"),
            "wp:base_blog_url" => base_blog_url = read_element_text(xml, &mut pos, "wp:base_blog_url"),
            "wp:wxr_version" => wxr_version = read_element_text(xml, &mut pos, "wp:wxr_version"),
            _ => {
                // Skip other channel-level simple tags
                let _ = read_element_text(xml, &mut pos, name);
            }
        }
    }

    if !in_channel {
        return Err(String::from("Invalid WXR XML: missing <channel> element"));
    }

    let mut seo_sources_mask = 0u8;
    let mut seo_mapped_posts = 0u64;
    let mut acf_mapped_posts = 0u64;
    let mut remote_media_urls: BTreeSet<String> = BTreeSet::new();
    let mut custom_post_types: BTreeSet<String> = BTreeSet::new();

    let mut items_seo: Vec<WxrSeo> = Vec::with_capacity(items.len());
    let mut items_acf: Vec<BTreeMap<String, AcfExtractedValue>> = Vec::with_capacity(items.len());

    for item in &items {
        if !matches!(
            item.post_type.as_str(),
            "post" | "page" | "attachment" | "revision" | "nav_menu_item" | "wp_global_styles" | "wp_navigation" | "wp_template" | "wp_template_part"
        ) {
            custom_post_types.insert(item.post_type.clone());
        }
        if !item.attachment_url.is_empty() {
            let lower = item.attachment_url.to_ascii_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") {
                remote_media_urls.insert(item.attachment_url.clone());
            }
        }
        if !item.content.is_empty() {
            collect_inline_img_urls(&item.content, &mut remote_media_urls);
        }

        let seo = extract_seo(&item.postmeta, &mut seo_sources_mask);
        if seo.has_any() {
            seo_mapped_posts += 1;
            if let Some(og) = &seo.og_image {
                let lower = og.to_ascii_lowercase();
                if lower.starts_with("http://") || lower.starts_with("https://") {
                    remote_media_urls.insert(og.clone());
                }
            }
        }
        items_seo.push(seo);

        let acf = extract_acf(&item.postmeta);
        if !acf.is_empty() {
            acf_mapped_posts += 1;
        }
        items_acf.push(acf);
    }

    let detected_seo_plugin = match seo_sources_mask {
        0 => "none",
        1 => "yoast",
        2 => "rankmath",
        4 => "aioseo",
        _ => "mixed",
    };

    // Emit compact JSON directly without intermediate serde structures
    let mut out = String::with_capacity(xml.len().min(2_000_000) + 1024);
    out.push_str("{\"siteTitle\":");
    push_json_str(&mut out, &site_title);
    out.push_str(",\"siteUrl\":");
    push_json_str(&mut out, &site_url);
    out.push_str(",\"baseSiteUrl\":");
    push_json_str(&mut out, if base_site_url.is_empty() { &site_url } else { &base_site_url });
    out.push_str(",\"baseBlogUrl\":");
    push_json_str(&mut out, if base_blog_url.is_empty() { &site_url } else { &base_blog_url });
    out.push_str(",\"wxrVersion\":");
    push_json_str(&mut out, &wxr_version);
    out.push_str(",\"detectedSeoPlugin\":");
    push_json_str(&mut out, detected_seo_plugin);
    out.push_str(",\"seoMappedPosts\":");
    push_json_u64(&mut out, seo_mapped_posts);
    out.push_str(",\"acfMappedPosts\":");
    push_json_u64(&mut out, acf_mapped_posts);

    out.push_str(",\"customPostTypesDetected\":[");
    for (i, cpt) in custom_post_types.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_json_str(&mut out, cpt);
    }
    out.push_str("],\"remoteMediaUrls\":[");
    for (i, url) in remote_media_urls.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_json_str(&mut out, url);
    }
    out.push_str("],\"authors\":[");
    for (i, a) in authors.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"id\":");
        push_json_i64(&mut out, a.id);
        out.push_str(",\"login\":");
        push_json_str(&mut out, &a.login);
        out.push_str(",\"email\":");
        push_json_str(&mut out, &a.email);
        out.push_str(",\"displayName\":");
        push_json_str(&mut out, &a.display_name);
        out.push_str(",\"firstName\":");
        push_json_str(&mut out, &a.first_name);
        out.push_str(",\"lastName\":");
        push_json_str(&mut out, &a.last_name);
        out.push('}');
    }
    out.push_str("],\"categories\":[");
    for (i, c) in categories.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"termId\":");
        push_json_i64(&mut out, c.term_id);
        out.push_str(",\"slug\":");
        push_json_str(&mut out, &c.slug);
        out.push_str(",\"parent\":");
        push_json_str(&mut out, &c.parent);
        out.push_str(",\"name\":");
        push_json_str(&mut out, &c.name);
        out.push_str(",\"description\":");
        push_json_str(&mut out, &c.description);
        out.push('}');
    }
    out.push_str("],\"tags\":[");
    for (i, t) in tags.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"termId\":");
        push_json_i64(&mut out, t.term_id);
        out.push_str(",\"slug\":");
        push_json_str(&mut out, &t.slug);
        out.push_str(",\"name\":");
        push_json_str(&mut out, &t.name);
        out.push_str(",\"description\":");
        push_json_str(&mut out, &t.description);
        out.push('}');
    }
    out.push_str("],\"terms\":[");
    for (i, t) in terms.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"termId\":");
        push_json_i64(&mut out, t.term_id);
        out.push_str(",\"taxonomy\":");
        push_json_str(&mut out, &t.taxonomy);
        out.push_str(",\"slug\":");
        push_json_str(&mut out, &t.slug);
        out.push_str(",\"parent\":");
        push_json_str(&mut out, &t.parent);
        out.push_str(",\"name\":");
        push_json_str(&mut out, &t.name);
        out.push_str(",\"description\":");
        push_json_str(&mut out, &t.description);
        out.push('}');
    }

    out.push_str("],\"items\":[");
    for (idx, item) in items.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push_str("{\"id\":");
        push_json_i64(&mut out, item.id);
        out.push_str(",\"title\":");
        push_json_str(&mut out, &item.title);
        out.push_str(",\"link\":");
        push_json_str(&mut out, &item.link);
        out.push_str(",\"creator\":");
        push_json_str(&mut out, &item.creator);
        out.push_str(",\"content\":");
        push_json_str(&mut out, &item.content);
        out.push_str(",\"excerpt\":");
        push_json_str(&mut out, &item.excerpt);
        out.push_str(",\"date\":");
        push_json_str(&mut out, &item.date);
        out.push_str(",\"dateGmt\":");
        push_json_str(&mut out, &item.date_gmt);
        out.push_str(",\"modified\":");
        push_json_str(&mut out, &item.modified);
        out.push_str(",\"modifiedGmt\":");
        push_json_str(&mut out, &item.modified_gmt);
        out.push_str(",\"commentStatus\":");
        push_json_str(&mut out, &item.comment_status);
        out.push_str(",\"pingStatus\":");
        push_json_str(&mut out, &item.ping_status);
        out.push_str(",\"slug\":");
        push_json_str(&mut out, &item.slug);
        out.push_str(",\"status\":");
        push_json_str(&mut out, &item.status);
        out.push_str(",\"parentId\":");
        push_json_i64(&mut out, item.parent_id);
        out.push_str(",\"menuOrder\":");
        push_json_i64(&mut out, item.menu_order);
        out.push_str(",\"postType\":");
        push_json_str(&mut out, &item.post_type);
        out.push_str(",\"password\":");
        push_json_str(&mut out, &item.password);
        out.push_str(",\"sticky\":");
        out.push_str(if item.sticky { "true" } else { "false" });
        out.push_str(",\"attachmentUrl\":");
        push_json_str(&mut out, &item.attachment_url);

        out.push_str(",\"terms\":[");
        for (ti, t) in item.terms.iter().enumerate() {
            if ti > 0 {
                out.push(',');
            }
            out.push_str("{\"taxonomy\":");
            push_json_str(&mut out, &t.taxonomy);
            out.push_str(",\"slug\":");
            push_json_str(&mut out, &t.slug);
            out.push_str(",\"name\":");
            push_json_str(&mut out, &t.name);
            out.push('}');
        }

        out.push_str("],\"postmeta\":[");
        for (mi, (mk, mv)) in item.postmeta.iter().enumerate() {
            if mi > 0 {
                out.push(',');
            }
            out.push_str("{\"key\":");
            push_json_str(&mut out, mk);
            out.push_str(",\"value\":");
            push_json_str(&mut out, mv);
            out.push('}');
        }

        out.push_str("],\"comments\":[");
        for (ci, c) in item.comments.iter().enumerate() {
            if ci > 0 {
                out.push(',');
            }
            out.push_str("{\"id\":");
            push_json_i64(&mut out, c.id);
            out.push_str(",\"author\":");
            push_json_str(&mut out, &c.author);
            out.push_str(",\"authorEmail\":");
            push_json_str(&mut out, &c.author_email);
            out.push_str(",\"authorUrl\":");
            push_json_str(&mut out, &c.author_url);
            out.push_str(",\"date\":");
            push_json_str(&mut out, &c.date);
            out.push_str(",\"dateGmt\":");
            push_json_str(&mut out, &c.date_gmt);
            out.push_str(",\"content\":");
            push_json_str(&mut out, &c.content);
            out.push_str(",\"approved\":");
            push_json_str(&mut out, &c.approved);
            out.push_str(",\"commentType\":");
            push_json_str(&mut out, &c.comment_type);
            out.push_str(",\"parentId\":");
            push_json_i64(&mut out, c.parent_id);
            out.push_str(",\"userId\":");
            push_json_i64(&mut out, c.user_id);
            out.push('}');
        }
        out.push(']');

        let seo = &items_seo[idx];
        if seo.has_any() {
            out.push_str(",\"seo\":{\"source\":");
            push_json_str(&mut out, seo.source);
            if let Some(t) = &seo.seo_title {
                out.push_str(",\"seoTitle\":");
                push_json_str(&mut out, t);
            }
            if let Some(d) = &seo.seo_description {
                out.push_str(",\"seoDescription\":");
                push_json_str(&mut out, d);
            }
            if let Some(img) = &seo.og_image {
                out.push_str(",\"ogImage\":");
                push_json_str(&mut out, img);
            }
            if let Some(can) = &seo.canonical_url {
                out.push_str(",\"canonicalUrl\":");
                push_json_str(&mut out, can);
            }
            if seo.noindex {
                out.push_str(",\"noindex\":true");
            }
            out.push('}');
        }

        let acf = &items_acf[idx];
        if !acf.is_empty() {
            out.push_str(",\"acf\":{");
            for (ai, (ak, av)) in acf.iter().enumerate() {
                if ai > 0 {
                    out.push(',');
                }
                push_json_str(&mut out, ak);
                out.push(':');
                match av {
                    AcfExtractedValue::Scalar(s) => push_json_str(&mut out, s),
                    AcfExtractedValue::Repeater(rows) => {
                        out.push('[');
                        for (ri, row) in rows.iter().enumerate() {
                            if ri > 0 {
                                out.push(',');
                            }
                            out.push('{');
                            for (fi, (fk, fv)) in row.iter().enumerate() {
                                if fi > 0 {
                                    out.push(',');
                                }
                                push_json_str(&mut out, fk);
                                out.push(':');
                                push_json_str(&mut out, fv);
                            }
                            out.push('}');
                        }
                        out.push(']');
                    }
                }
            }
            out.push('}');
        }

        out.push('}');
    }

    out.push_str("]}");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use spooky_json::parse_json;

    #[test]
    fn parses_wxr_with_yoast_acf_repeaters_comments_and_media() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Old Site &amp; Co</title>
    <link>https://old.example.com</link>
    <wp:wxr_version>1.2</wp:wxr_version>
    <wp:author><wp:author_id>1</wp:author_id><wp:author_login><![CDATA[alice]]></wp:author_login><wp:author_email><![CDATA[alice@example.com]]></wp:author_email><wp:author_display_name><![CDATA[Alice]]></wp:author_display_name></wp:author>
    <item>
      <title><![CDATA[Hello & Welcome]]></title>
      <link>https://old.example.com/hello/</link>
      <dc:creator><![CDATA[alice]]></dc:creator>
      <content:encoded><![CDATA[<p>Body with <img src="https://old.example.com/uploads/pic.png" alt="Pic" /></p>]]></content:encoded>
      <wp:post_id>42</wp:post_id>
      <wp:post_type><![CDATA[portfolio]]></wp:post_type>
      <wp:status><![CDATA[publish]]></wp:status>
      <wp:post_name><![CDATA[hello]]></wp:post_name>
      <category domain="category" nicename="news"><![CDATA[News]]></category>
      <wp:postmeta><wp:meta_key><![CDATA[_yoast_wpseo_title]]></wp:meta_key><wp:meta_value><![CDATA[Yoast Hello]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[_yoast_wpseo_meta-robots-noindex]]></wp:meta_key><wp:meta_value><![CDATA[1]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[client]]></wp:meta_key><wp:meta_value><![CDATA[Acme]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[_client]]></wp:meta_key><wp:meta_value><![CDATA[field_client]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[specs]]></wp:meta_key><wp:meta_value><![CDATA[2]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[_specs]]></wp:meta_key><wp:meta_value><![CDATA[field_specs]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[specs_0_label]]></wp:meta_key><wp:meta_value><![CDATA[Speed]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[_specs_0_label]]></wp:meta_key><wp:meta_value><![CDATA[field_l]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[specs_1_label]]></wp:meta_key><wp:meta_value><![CDATA[Cost]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key><![CDATA[_specs_1_label]]></wp:meta_key><wp:meta_value><![CDATA[field_l]]></wp:meta_value></wp:postmeta>
      <wp:comment><wp:comment_id>7</wp:comment_id><wp:comment_author><![CDATA[Bob]]></wp:comment_author><wp:comment_content><![CDATA[Nice!]]></wp:comment_content><wp:comment_approved><![CDATA[1]]></wp:comment_approved></wp:comment>
    </item>
  </channel>
</rss>"#;

        let json_str = parse_wxr_json(xml).expect("valid wxr");
        let doc = parse_json(&json_str).expect("valid json");
        let root = doc.root();
        assert_eq!(root.get("siteTitle").and_then(|v| v.as_str()), Some("Old Site & Co"));
        assert_eq!(root.get("detectedSeoPlugin").and_then(|v| v.as_str()), Some("yoast"));
        assert_eq!(root.get("seoMappedPosts").and_then(|v| v.as_u64()), Some(1));
        assert_eq!(root.get("acfMappedPosts").and_then(|v| v.as_u64()), Some(1));

        let item = root.get("items").and_then(|v| v.as_array()).unwrap().first().unwrap();
        assert_eq!(item.get("title").and_then(|v| v.as_str()), Some("Hello & Welcome"));
        assert_eq!(item.get("seo").and_then(|s| s.get("seoTitle")).and_then(|v| v.as_str()), Some("Yoast Hello"));
        assert_eq!(item.get("seo").and_then(|s| s.get("noindex")).and_then(|v| v.as_bool()), Some(true));
        let acf = item.get("acf").unwrap();
        assert_eq!(acf.get("client").and_then(|v| v.as_str()), Some("Acme"));
        let specs = acf.get("specs").and_then(|v| v.as_array()).unwrap();
        assert_eq!(specs.len(), 2);
        assert_eq!(specs.get(0).unwrap().get("label").and_then(|v| v.as_str()), Some("Speed"));
        assert_eq!(specs.get(1).unwrap().get("label").and_then(|v| v.as_str()), Some("Cost"));

        let media = root.get("remoteMediaUrls").and_then(|v| v.as_array()).unwrap();
        assert_eq!(media.len(), 1);
        assert_eq!(media.first().unwrap().as_str(), Some("https://old.example.com/uploads/pic.png"));
    }
}
