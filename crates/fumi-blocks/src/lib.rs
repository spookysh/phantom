//! SIMD128-accelerated Gutenberg Block Comment Grammar parser/serializer
//! and single-pass `WP_HTML_Tag_Processor` HTML kernels (`crates/wp-blocks`).
//!
//! Zero external dependencies beyond workspace `spooky-simd` and `spooky-json`.

use spooky_json::{JsonRef, parse_json, push_json_str, push_json_u64};
use spooky_simd::find_byte;
use std::collections::BTreeMap;

// ============================================================================
// 1. Gutenberg Block Comment Grammar Parser & Serializer
// ============================================================================

struct BlockNode<'a> {
    block_name: Option<String>,
    attrs_json: &'a str, // validated JSON object slice, or "{}"
    inner_blocks: Vec<BlockNode<'a>>,
    inner_html: String,
    inner_content: Vec<Option<String>>,
}

struct StackFrame<'a> {
    block: BlockNode<'a>,
    token_start: usize,
    token_len: usize,
    prev_offset: usize,
    leading_html_start: Option<usize>,
}

struct BlockToken<'a> {
    start: usize,
    len: usize,
    is_closer: bool,
    is_void: bool,
    block_name: String,
    attrs_json: &'a str,
}

#[inline]
fn is_ident_start(b: u8) -> bool {
    b.is_ascii_lowercase()
}

#[inline]
fn is_ident_char(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-'
}

/// Attempts to parse a Gutenberg block comment starting at `bytes[start]` (which must be `b'<'`).
fn match_block_comment<'a>(doc: &'a str, start: usize) -> Option<BlockToken<'a>> {
    let bytes = doc.as_bytes();
    let n = bytes.len();
    if start + 12 > n || !bytes[start..].starts_with(b"<!--") {
        return None;
    }
    let mut i = start + 4;
    let ws0 = i;
    while i < n && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i == ws0 {
        return None;
    }

    let is_closer = if i < n && bytes[i] == b'/' {
        i += 1;
        true
    } else {
        false
    };

    if i + 3 > n || !bytes[i..].starts_with(b"wp:") {
        return None;
    }
    i += 3;

    // Parse first identifier (either namespace or short block name)
    if i >= n || !is_ident_start(bytes[i]) {
        return None;
    }
    let id1_start = i;
    i += 1;
    while i < n && is_ident_char(bytes[i]) {
        i += 1;
    }
    let id1 = &doc[id1_start..i];

    let block_name = if i < n && bytes[i] == b'/' {
        i += 1;
        if i >= n || !is_ident_start(bytes[i]) {
            return None;
        }
        let id2_start = i;
        i += 1;
        while i < n && is_ident_char(bytes[i]) {
            i += 1;
        }
        let mut full = String::with_capacity(id1.len() + 1 + (i - id2_start));
        full.push_str(id1);
        full.push('/');
        full.push_str(&doc[id2_start..i]);
        full
    } else {
        let mut full = String::with_capacity(5 + id1.len());
        full.push_str("core/");
        full.push_str(id1);
        full
    };

    // Must have >= 1 whitespace after block name
    let ws1 = i;
    while i < n && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i == ws1 {
        return None;
    }

    // Optional JSON object `{ ... }`
    let mut attrs_json: &'a str = "{}";
    if i < n && bytes[i] == b'{' {
        let json_start = i;
        let mut depth = 0u32;
        let mut in_str = false;
        let mut escaped = false;
        while i < n {
            let b = bytes[i];
            if in_str {
                if escaped {
                    escaped = false;
                } else if b == b'\\' {
                    escaped = true;
                } else if b == b'"' {
                    in_str = false;
                }
            } else {
                match b {
                    b'"' => in_str = true,
                    b'{' => depth += 1,
                    b'}' => {
                        depth -= 1;
                        if depth == 0 {
                            i += 1;
                            break;
                        }
                    }
                    _ => {}
                }
            }
            i += 1;
        }
        if depth != 0 {
            return None;
        }
        let candidate = &doc[json_start..i];
        // Must have >= 1 whitespace after JSON attrs before `/` or `-->`
        let ws2 = i;
        while i < n && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i == ws2 {
            return None;
        }
        if candidate != "{}" {
            if let Some(parsed) = parse_json(candidate) {
                if parsed.root().is_object() {
                    attrs_json = candidate;
                }
            }
        }
    }

    let is_void = if i < n && bytes[i] == b'/' {
        i += 1;
        true
    } else {
        false
    };

    if i + 3 > n || !bytes[i..].starts_with(b"-->") {
        return None;
    }
    i += 3;

    Some(BlockToken {
        start,
        len: i - start,
        is_closer,
        is_void,
        block_name,
        attrs_json,
    })
}

fn add_inner_block<'a>(
    doc: &'a str,
    stack: &mut [StackFrame<'a>],
    block: BlockNode<'a>,
    token_start: usize,
    token_len: usize,
    last_offset: Option<usize>,
) {
    let parent = stack.last_mut().unwrap();
    parent.block.inner_blocks.push(block);
    let html = &doc[parent.prev_offset..token_start];
    if !html.is_empty() {
        parent.block.inner_html.push_str(html);
        parent.block.inner_content.push(Some(String::from(html)));
    }
    parent.block.inner_content.push(None);
    parent.prev_offset = last_offset.unwrap_or(token_start + token_len);
}

fn add_block_from_stack<'a>(
    doc: &'a str,
    stack: &mut Vec<StackFrame<'a>>,
    output: &mut Vec<BlockNode<'a>>,
    end_offset: usize,
) {
    let mut top = stack.pop().unwrap();
    if let Some(leading_start) = top.leading_html_start {
        let leading = &doc[leading_start..top.token_start];
        if !leading.is_empty() {
            output.push(BlockNode {
                block_name: None,
                attrs_json: "{}",
                inner_blocks: Vec::new(),
                inner_html: String::from(leading),
                inner_content: vec![Some(String::from(leading))],
            });
        }
    }
    let tail = &doc[top.prev_offset..end_offset];
    if !tail.is_empty() {
        top.block.inner_html.push_str(tail);
        top.block.inner_content.push(Some(String::from(tail)));
    }
    output.push(top.block);
}

fn write_block_node_json(node: &BlockNode<'_>, out: &mut String) {
    out.push_str("{\"blockName\":");
    match &node.block_name {
        Some(name) => push_json_str(out, name),
        None => out.push_str("null"),
    }
    out.push_str(",\"attrs\":");
    out.push_str(node.attrs_json);
    out.push_str(",\"innerBlocks\":[");
    for (i, child) in node.inner_blocks.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_block_node_json(child, out);
    }
    out.push_str("],\"innerHTML\":");
    push_json_str(out, &node.inner_html);
    out.push_str(",\"innerContent\":[");
    for (i, chunk) in node.inner_content.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        match chunk {
            Some(s) => push_json_str(out, s),
            None => out.push_str("null"),
        }
    }
    out.push_str("]}");
}

/// Parses a Gutenberg block document into a JSON array of `ParsedBlock` objects.
pub fn parse_blocks_json(document: &str) -> String {
    let bytes = document.as_bytes();
    let n = bytes.len();
    let mut output: Vec<BlockNode<'_>> = Vec::new();
    let mut stack: Vec<StackFrame<'_>> = Vec::new();
    let mut offset = 0usize;
    let mut scan = 0usize;

    while scan < n {
        let Some(rel) = find_byte(&bytes[scan..], b'<') else {
            break;
        };
        let lt = scan + rel;
        let Some(tok) = match_block_comment(document, lt) else {
            scan = lt + 1;
            continue;
        };
        scan = tok.start + tok.len;

        if tok.is_void {
            let block = BlockNode {
                block_name: Some(tok.block_name),
                attrs_json: tok.attrs_json,
                inner_blocks: Vec::new(),
                inner_html: String::new(),
                inner_content: Vec::new(),
            };
            if stack.is_empty() {
                if tok.start > offset {
                    let html = &document[offset..tok.start];
                    output.push(BlockNode {
                        block_name: None,
                        attrs_json: "{}",
                        inner_blocks: Vec::new(),
                        inner_html: String::from(html),
                        inner_content: vec![Some(String::from(html))],
                    });
                }
                output.push(block);
            } else {
                add_inner_block(document, &mut stack, block, tok.start, tok.len, None);
            }
            offset = tok.start + tok.len;
            continue;
        }

        if !tok.is_closer {
            let leading_html_start = if stack.is_empty() && tok.start > offset {
                Some(offset)
            } else {
                None
            };
            stack.push(StackFrame {
                block: BlockNode {
                    block_name: Some(tok.block_name),
                    attrs_json: tok.attrs_json,
                    inner_blocks: Vec::new(),
                    inner_html: String::new(),
                    inner_content: Vec::new(),
                },
                token_start: tok.start,
                token_len: tok.len,
                prev_offset: tok.start + tok.len,
                leading_html_start,
            });
            offset = tok.start + tok.len;
            continue;
        }

        // Closer tag
        if stack.is_empty() {
            if tok.start > offset {
                let html = &document[offset..tok.start];
                output.push(BlockNode {
                    block_name: None,
                    attrs_json: "{}",
                    inner_blocks: Vec::new(),
                    inner_html: String::from(html),
                    inner_content: vec![Some(String::from(html))],
                });
            }
            offset = tok.start + tok.len;
            continue;
        }

        let match_idx = stack
            .iter()
            .rposition(|f| f.block.block_name.as_deref() == Some(tok.block_name.as_str()));
        let Some(match_idx) = match_idx else {
            continue;
        };

        while stack.len() - 1 > match_idx {
            let mut orphan = stack.pop().unwrap();
            let tail = &document[orphan.prev_offset..tok.start];
            if !tail.is_empty() {
                orphan.block.inner_html.push_str(tail);
                orphan.block.inner_content.push(Some(String::from(tail)));
            }
            add_inner_block(
                document,
                &mut stack,
                orphan.block,
                orphan.token_start,
                orphan.token_len,
                Some(tok.start),
            );
        }

        if stack.len() == 1 {
            add_block_from_stack(document, &mut stack, &mut output, tok.start);
        } else {
            let mut finished = stack.pop().unwrap();
            let tail = &document[finished.prev_offset..tok.start];
            if !tail.is_empty() {
                finished.block.inner_html.push_str(tail);
                finished.block.inner_content.push(Some(String::from(tail)));
            }
            add_inner_block(
                document,
                &mut stack,
                finished.block,
                finished.token_start,
                finished.token_len,
                Some(tok.start + tok.len),
            );
        }
        offset = tok.start + tok.len;
    }

    while stack.len() > 1 {
        let mut orphan = stack.pop().unwrap();
        let tail = &document[orphan.prev_offset..];
        if !tail.is_empty() {
            orphan.block.inner_html.push_str(tail);
            orphan.block.inner_content.push(Some(String::from(tail)));
        }
        add_inner_block(
            document,
            &mut stack,
            orphan.block,
            orphan.token_start,
            orphan.token_len,
            Some(n),
        );
    }
    if stack.len() == 1 {
        add_block_from_stack(document, &mut stack, &mut output, n);
        offset = n;
    }

    if offset < n {
        let html = &document[offset..];
        output.push(BlockNode {
            block_name: None,
            attrs_json: "{}",
            inner_blocks: Vec::new(),
            inner_html: String::from(html),
            inner_content: vec![Some(String::from(html))],
        });
    }

    let mut out = String::with_capacity(document.len() * 2 + 64);
    out.push('[');
    for (i, node) in output.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_block_node_json(node, &mut out);
    }
    out.push(']');
    out
}

fn serialize_block_ref(block: JsonRef<'_, '_>, out: &mut String) {
    let block_name = block.get("blockName").and_then(|v| v.as_str());
    let Some(block_name) = block_name else {
        if let Some(html) = block.get("innerHTML").and_then(|v| v.as_str()) {
            out.push_str(html);
        }
        return;
    };

    let short_name = block_name.strip_prefix("core/").unwrap_or(block_name);
    let mut attrs_str = String::new();
    if let Some(attrs) = block.get("attrs") {
        if let Some(obj) = attrs.as_object() {
            if !obj.is_empty() {
                let raw_json = attrs.to_json_string();
                let escaped = raw_json
                    .replace("--", "\\u002d\\u002d")
                    .replace('<', "\\u003c")
                    .replace('>', "\\u003e")
                    .replace('&', "\\u0026");
                attrs_str.push_str(&escaped);
                attrs_str.push(' ');
            }
        }
    }

    let inner_blocks = block.get("innerBlocks").and_then(|v| v.as_array());
    let inner_content = block.get("innerContent").and_then(|v| v.as_array());
    let mut content = String::new();
    let mut inner_idx = 0usize;
    if let Some(chunks) = inner_content {
        for chunk in chunks.iter() {
            if chunk.is_null() {
                if let Some(child) = inner_blocks.and_then(|arr| arr.get(inner_idx)) {
                    serialize_block_ref(child, &mut content);
                }
                inner_idx += 1;
            } else if let Some(s) = chunk.as_str() {
                content.push_str(s);
            }
        }
    }

    let inner_blocks_len = inner_blocks.map_or(0, |a| a.len());
    out.push_str("<!-- wp:");
    out.push_str(short_name);
    out.push(' ');
    out.push_str(&attrs_str);
    if content.is_empty() && inner_blocks_len == 0 {
        out.push_str("/-->");
    } else {
        out.push_str("-->");
        out.push_str(&content);
        out.push_str("<!-- /wp:");
        out.push_str(short_name);
        out.push_str(" -->");
    }
}

/// Serializes a JSON array of `ParsedBlock` objects back into canonical Gutenberg comment markup.
pub fn serialize_blocks_from_json(blocks_json: &str) -> String {
    let Some(doc) = parse_json(blocks_json) else {
        return String::new();
    };
    let Some(arr) = doc.root().as_array() else {
        return String::new();
    };
    let mut out = String::with_capacity(blocks_json.len());
    for block in arr.iter() {
        serialize_block_ref(block, &mut out);
    }
    out
}

// ============================================================================
// 2. Single-Pass WP_HTML_Tag_Processor Kernels
// ============================================================================

fn escape_attr_into(out: &mut String, s: &str) {
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#039;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
}

fn strip_html_tags_fast(html: &str) -> String {
    let bytes = html.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    let mut prev_space = true;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let rest = &html[i..];
            if rest.starts_with("<!--") {
                if let Some(end) = rest.find("-->") {
                    i += end + 3;
                    if !prev_space {
                        out.push(' ');
                        prev_space = true;
                    }
                    continue;
                }
            }
            if let Some(gt) = find_byte(&bytes[i..], b'>') {
                i += gt + 1;
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                continue;
            }
        }
        let ch = html[i..].chars().next().unwrap();
        i += ch.len_utf8();
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn fold_latin_diacritic(ch: char) -> char {
    match ch {
        'à'..='å' | 'À'..='Å' => 'a',
        'ç' | 'Ç' => 'c',
        'è'..='ë' | 'È'..='Ë' => 'e',
        'ì'..='ï' | 'Ì'..='Ï' => 'i',
        'ñ' | 'Ñ' => 'n',
        'ò'..='ö' | 'Ò'..='Ö' | 'ø' | 'Ø' => 'o',
        'ù'..='ü' | 'Ù'..='Ü' => 'u',
        'ý' | 'ÿ' | 'Ý' => 'y',
        other => other,
    }
}

fn slugify_heading(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut prev_dash = true;
    for raw_ch in text.chars() {
        let code = raw_ch as u32;
        if (0x0300..=0x036f).contains(&code) {
            continue;
        }
        let ch = fold_latin_diacritic(raw_ch);
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_dash = false;
        } else if ch.is_whitespace() || ch == '-' || ch == '_' {
            if !prev_dash {
                out.push('-');
                prev_dash = true;
            }
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        String::from("section")
    } else {
        out
    }
}

/// Parses HTML tag attributes in insertion order (`Vec<(lowercase_name, Option<value>)>`).
fn parse_html_attrs(raw: &str) -> Vec<(String, Option<String>)> {
    let bytes = raw.as_bytes();
    let n = bytes.len();
    let mut out: Vec<(String, Option<String>)> = Vec::new();
    let mut i = 0usize;

    while i < n {
        while i < n && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= n {
            break;
        }
        let name_start = i;
        while i < n
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'/'
            && bytes[i] != b'>'
        {
            i += 1;
        }
        if i == name_start {
            i += 1;
            continue;
        }
        let name = raw[name_start..i].to_ascii_lowercase();
        while i < n && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let val = if i < n && bytes[i] == b'=' {
            i += 1;
            while i < n && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < n && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let vs = i;
                if let Some(end_rel) = find_byte(&bytes[vs..], quote) {
                    i = vs + end_rel + 1;
                    Some(String::from(&raw[vs..vs + end_rel]))
                } else {
                    i = n;
                    Some(String::from(&raw[vs..]))
                }
            } else {
                let vs = i;
                while i < n
                    && !bytes[i].is_ascii_whitespace()
                    && bytes[i] != b'>'
                    && bytes[i] != b'"'
                    && bytes[i] != b'\''
                {
                    i += 1;
                }
                Some(String::from(&raw[vs..i]))
            }
        } else {
            None
        };

        if let Some(existing) = out.iter_mut().find(|(k, _)| k == &name) {
            existing.1 = val;
        } else {
            out.push((name, val));
        }
    }
    out
}

fn find_existing_id(raw_attrs: &str) -> Option<String> {
    for (k, v) in parse_html_attrs(raw_attrs) {
        if k == "id" {
            if let Some(id) = v {
                if !id.is_empty() {
                    return Some(id);
                }
            }
        }
    }
    None
}

/// Single-pass `<h2>`–`<h4>` anchor ID injector returning `{"html":"...","headings":[...]}`.
pub fn inject_heading_anchors_json(html: &str) -> String {
    let bytes = html.as_bytes();
    let n = bytes.len();
    let mut used_ids: BTreeMap<String, usize> = BTreeMap::new();
    let mut headings: Vec<(u8, String, String)> = Vec::new();
    let mut out_html = String::with_capacity(n + 256);
    let mut last = 0usize;
    let mut i = 0usize;

    while i < n {
        let Some(rel) = find_byte(&bytes[i..], b'<') else {
            break;
        };
        let lt = i + rel;
        if lt + 3 < n
            && bytes[lt + 1].eq_ignore_ascii_case(&b'h')
            && matches!(bytes[lt + 2], b'2' | b'3' | b'4')
            && (bytes[lt + 3] == b'>' || bytes[lt + 3].is_ascii_whitespace())
        {
            let level = bytes[lt + 2] - b'0';
            if let Some(gt_rel) = find_byte(&bytes[lt + 3..], b'>') {
                let open_end = lt + 3 + gt_rel + 1;
                let raw_attrs = &html[lt + 3..open_end - 1];
                // Find matching </h{level}>
                let mut close_pos = None;
                let mut scan = open_end;
                while scan < n {
                    let Some(cr) = find_byte(&bytes[scan..], b'<') else {
                        break;
                    };
                    let clt = scan + cr;
                    if clt + 4 < n
                        && bytes[clt + 1] == b'/'
                        && bytes[clt + 2].eq_ignore_ascii_case(&b'h')
                        && bytes[clt + 3] == bytes[lt + 2]
                        && bytes[clt + 4] == b'>'
                    {
                        close_pos = Some((clt, clt + 5));
                        break;
                    }
                    scan = clt + 1;
                }

                if let Some((inner_end, full_end)) = close_pos {
                    let inner = &html[open_end..inner_end];
                    let plain = strip_html_tags_fast(inner);
                    if !plain.is_empty() {
                        out_html.push_str(&html[last..lt]);
                        if let Some(existing_id) = find_existing_id(raw_attrs) {
                            *used_ids.entry(existing_id.clone()).or_insert(0) += 1;
                            headings.push((level, existing_id, plain));
                            out_html.push_str(&html[lt..full_end]);
                        } else {
                            let base = slugify_heading(&plain);
                            let count = used_ids.entry(base.clone()).or_insert(0);
                            let id = if *count == 0 {
                                base
                            } else {
                                format!("{base}-{}", *count + 1)
                            };
                            *count += 1;

                            out_html.push_str("<h");
                            out_html.push((b'0' + level) as char);
                            out_html.push_str(raw_attrs);
                            out_html.push_str(" id=\"");
                            escape_attr_into(&mut out_html, &id);
                            out_html.push_str("\">");
                            out_html.push_str(inner);
                            out_html.push_str("</h");
                            out_html.push((b'0' + level) as char);
                            out_html.push('>');

                            headings.push((level, id, plain));
                        }
                        last = full_end;
                        i = full_end;
                        continue;
                    }
                }
            }
        }
        i = lt + 1;
    }

    out_html.push_str(&html[last..]);

    // Pack as `<headingsJson>\0<outHtml>` to avoid JSON-escaping the entire HTML payload across FFI.
    let mut packed = String::with_capacity(out_html.len() + headings.len() * 48 + 4);
    packed.push('[');
    for (idx, (level, id, text)) in headings.iter().enumerate() {
        if idx > 0 {
            packed.push(',');
        }
        packed.push_str("{\"level\":");
        push_json_u64(&mut packed, *level as u64);
        packed.push_str(",\"id\":");
        push_json_str(&mut packed, id);
        packed.push_str(",\"text\":");
        push_json_str(&mut packed, text);
        packed.push('}');
    }
    packed.push(']');
    packed.push('\0');
    packed.push_str(&out_html);
    packed
}

fn extract_http_host(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let after_scheme = if let Some(rest) = trimmed.strip_prefix("https://").or_else(|| trimmed.strip_prefix("HTTPS://")) {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://").or_else(|| trimmed.strip_prefix("HTTP://")) {
        rest
    } else {
        // Case-insensitive scheme check
        let bytes = trimmed.as_bytes();
        if bytes.len() >= 8 && bytes[..8].eq_ignore_ascii_case(b"https://") {
            &trimmed[8..]
        } else if bytes.len() >= 7 && bytes[..7].eq_ignore_ascii_case(b"http://") {
            &trimmed[7..]
        } else {
            return None;
        }
    };
    let end = after_scheme
        .bytes()
        .position(|b| matches!(b, b'/' | b'?' | b'#'))
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..end];
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    let host = if host_port.starts_with('[') {
        host_port.split(']').next().map(|s| format!("{s}]"))?
    } else {
        host_port.split(':').next()?.to_string()
    };
    if host.is_empty() {
        None
    } else {
        Some(host.to_ascii_lowercase())
    }
}

fn write_serialized_attrs(attrs: &[(String, Option<String>)], out: &mut String) {
    for (k, v) in attrs {
        out.push(' ');
        out.push_str(k);
        if let Some(val) = v {
            out.push_str("=\"");
            escape_attr_into(out, val);
            out.push('"');
        }
    }
}

/// Single-pass HTML tag enhancer:
/// - External `<a>` links get `target="_blank"` (if absent) and `rel` merged with `noopener noreferrer`.
/// - `<img>` tags get `loading="lazy"` and `decoding="async"` (if absent).
pub fn enhance_links_and_images(html: &str, site_url: &str) -> String {
    let site_host = extract_http_host(site_url);
    let bytes = html.as_bytes();
    let n = bytes.len();
    let mut out = String::with_capacity(n + 256);
    let mut last = 0usize;
    let mut i = 0usize;

    while i < n {
        let Some(rel) = find_byte(&bytes[i..], b'<') else {
            break;
        };
        let lt = i + rel;

        // Check `<a ` (external link decoration)
        if lt + 2 < n && bytes[lt + 1].eq_ignore_ascii_case(&b'a') && bytes[lt + 2].is_ascii_whitespace() {
            if let Some(gt_rel) = find_byte(&bytes[lt + 2..], b'>') {
                let tag_end = lt + 2 + gt_rel + 1;
                let raw_attrs = &html[lt + 2..tag_end - 1];
                let mut attrs = parse_html_attrs(raw_attrs);
                let is_ext = attrs
                    .iter()
                    .find(|(k, _)| k == "href")
                    .and_then(|(_, v)| v.as_deref())
                    .and_then(extract_http_host)
                    .is_some_and(|h| site_host.as_deref().is_none_or(|sh| h != sh));

                if is_ext {
                    out.push_str(&html[last..lt]);
                    if !attrs.iter().any(|(k, _)| k == "target") {
                        attrs.push((String::from("target"), Some(String::from("_blank"))));
                    }
                    let mut tokens: Vec<String> = Vec::new();
                    if let Some((_, Some(existing_rel))) = attrs.iter().find(|(k, _)| k == "rel") {
                        for tok in existing_rel.split_ascii_whitespace() {
                            if !tokens.iter().any(|t| t == tok) {
                                tokens.push(String::from(tok));
                            }
                        }
                    }
                    if !tokens.iter().any(|t| t == "noopener") {
                        tokens.push(String::from("noopener"));
                    }
                    if !tokens.iter().any(|t| t == "noreferrer") {
                        tokens.push(String::from("noreferrer"));
                    }
                    let merged_rel = tokens.join(" ");
                    if let Some((_, val)) = attrs.iter_mut().find(|(k, _)| k == "rel") {
                        *val = Some(merged_rel);
                    } else {
                        attrs.push((String::from("rel"), Some(merged_rel)));
                    }
                    out.push_str("<a");
                    write_serialized_attrs(&attrs, &mut out);
                    out.push('>');
                    last = tag_end;
                }
                i = tag_end;
                continue;
            }
        }

        // Check `<img ` (lazy loading + async decoding)
        if lt + 4 < n
            && bytes[lt + 1].eq_ignore_ascii_case(&b'i')
            && bytes[lt + 2].eq_ignore_ascii_case(&b'm')
            && bytes[lt + 3].eq_ignore_ascii_case(&b'g')
            && bytes[lt + 4].is_ascii_whitespace()
        {
            if let Some(gt_rel) = find_byte(&bytes[lt + 4..], b'>') {
                let tag_end = lt + 4 + gt_rel + 1;
                let inside = &html[lt + 4..tag_end - 1];
                let (raw_attrs, closing) = if let Some(stripped) = inside.strip_suffix('/') {
                    let trimmed_end = stripped.trim_end();
                    let trailing_ws = &inside[trimmed_end.len()..];
                    (trimmed_end, trailing_ws)
                } else {
                    (inside, "")
                };
                let mut attrs = parse_html_attrs(raw_attrs);
                let has_loading = attrs.iter().any(|(k, _)| k == "loading");
                let has_decoding = attrs.iter().any(|(k, _)| k == "decoding");
                if !has_loading || !has_decoding {
                    out.push_str(&html[last..lt]);
                    if !has_loading {
                        attrs.push((String::from("loading"), Some(String::from("lazy"))));
                    }
                    if !has_decoding {
                        attrs.push((String::from("decoding"), Some(String::from("async"))));
                    }
                    out.push_str("<img");
                    write_serialized_attrs(&attrs, &mut out);
                    out.push_str(closing);
                    out.push('>');
                    last = tag_end;
                }
                i = tag_end;
                continue;
            }
        }

        i = lt + 1;
    }

    out.push_str(&html[last..]);
    out
}

fn is_block_tag_name(tag: &str) -> bool {
    matches!(
        tag,
        "table"
            | "thead"
            | "tfoot"
            | "caption"
            | "col"
            | "colgroup"
            | "tbody"
            | "tr"
            | "td"
            | "th"
            | "div"
            | "dl"
            | "dd"
            | "dt"
            | "ul"
            | "ol"
            | "li"
            | "pre"
            | "form"
            | "map"
            | "area"
            | "blockquote"
            | "address"
            | "math"
            | "style"
            | "p"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "hr"
            | "fieldset"
            | "legend"
            | "section"
            | "article"
            | "aside"
            | "hgroup"
            | "header"
            | "footer"
            | "nav"
            | "figure"
            | "figcaption"
            | "details"
            | "menu"
            | "summary"
    )
}

fn starts_with_block_tag(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() < 2 || bytes[0] != b'<' {
        return false;
    }
    let mut i = 1usize;
    if bytes[i] == b'/' {
        i += 1;
    }
    let start = i;
    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-') {
        i += 1;
    }
    if i == start {
        return false;
    }
    // Check tag boundary (`\b`)
    if i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
        return false;
    }
    let tag = s[start..i].to_ascii_lowercase();
    is_block_tag_name(&tag) || tag.starts_with("wp-preserve-")
}

/// Faithful single-pass WordPress `wpautop` preserving `<pre>`, `<script>`, `<style>`, `<svg>`.
pub fn wpautop(text: &str, br: bool) -> String {
    if text.trim().is_empty() {
        return String::new();
    }

    // Normalize line endings (\r\n or \r -> \n)
    let mut norm = String::with_capacity(text.len() + 1);
    let tb = text.as_bytes();
    let mut idx = 0usize;
    while idx < tb.len() {
        if tb[idx] == b'\r' {
            norm.push('\n');
            if idx + 1 < tb.len() && tb[idx + 1] == b'\n' {
                idx += 2;
            } else {
                idx += 1;
            }
        } else {
            let start = idx;
            while idx < tb.len() && tb[idx] != b'\r' {
                idx += 1;
            }
            norm.push_str(&text[start..idx]);
        }
    }
    norm.push('\n');

    // Extract preserved blocks: <pre>, <script>, <style>, <svg>
    let mut preserved: Vec<String> = Vec::new();
    let mut pee = String::with_capacity(norm.len());
    let nb = norm.as_bytes();
    let mut i = 0usize;
    let mut last = 0usize;
    while i < nb.len() {
        let Some(rel) = find_byte(&nb[i..], b'<') else {
            break;
        };
        let lt = i + rel;
        let mut matched_tag: Option<&str> = None;
        for cand in ["pre", "script", "style", "svg"] {
            let clen = cand.len();
            if lt + 1 + clen < nb.len()
                && nb[lt + 1..lt + 1 + clen].eq_ignore_ascii_case(cand.as_bytes())
                && (nb[lt + 1 + clen] == b'>' || nb[lt + 1 + clen].is_ascii_whitespace())
            {
                matched_tag = Some(cand);
                break;
            }
        }
        if let Some(tag) = matched_tag {
            if let Some(gt_rel) = find_byte(&nb[lt + 1 + tag.len()..], b'>') {
                let open_end = lt + 1 + tag.len() + gt_rel + 1;
                // Find matching </tag>
                let mut scan = open_end;
                let mut close_end = None;
                while scan < nb.len() {
                    let Some(cr) = find_byte(&nb[scan..], b'<') else {
                        break;
                    };
                    let clt = scan + cr;
                    if clt + 2 + tag.len() < nb.len()
                        && nb[clt + 1] == b'/'
                        && nb[clt + 2..clt + 2 + tag.len()].eq_ignore_ascii_case(tag.as_bytes())
                        && nb[clt + 2 + tag.len()] == b'>'
                    {
                        close_end = Some(clt + 2 + tag.len() + 1);
                        break;
                    }
                    scan = clt + 1;
                }
                if let Some(end) = close_end {
                    pee.push_str(&norm[last..lt]);
                    let p_idx = preserved.len();
                    preserved.push(String::from(&norm[lt..end]));
                    pee.push_str("<wp-preserve-");
                    push_json_u64(&mut pee, p_idx as u64);
                    pee.push_str("></wp-preserve-");
                    push_json_u64(&mut pee, p_idx as u64);
                    pee.push('>');
                    last = end;
                    i = end;
                    continue;
                }
            }
        }
        i = lt + 1;
    }
    pee.push_str(&norm[last..]);

    // Split on blank lines (`\n[ \t]*\n+`) without regex
    let mut out = String::with_capacity(pee.len() + 64);
    let mut chunk_start = 0usize;
    let pb = pee.as_bytes();
    let mut p = 0usize;

    let emit_chunk = |raw_chunk: &str, out: &mut String| {
        let trimmed = raw_chunk.trim();
        if trimmed.is_empty() {
            return;
        }
        if starts_with_block_tag(trimmed) {
            out.push_str(trimmed);
            out.push('\n');
        } else {
            out.push_str("<p>");
            if br {
                let mut first = true;
                for line in trimmed.split('\n') {
                    if !first {
                        out.push_str("<br />\n");
                    }
                    out.push_str(line);
                    first = false;
                }
            } else {
                out.push_str(trimmed);
            }
            out.push_str("</p>\n");
        }
    };

    while p < pb.len() {
        let Some(rel) = find_byte(&pb[p..], b'\n') else {
            break;
        };
        let nl = p + rel;
        let mut q = nl + 1;
        while q < pb.len() && (pb[q] == b' ' || pb[q] == b'\t') {
            q += 1;
        }
        if q < pb.len() && pb[q] == b'\n' {
            emit_chunk(&pee[chunk_start..nl], &mut out);
            while q < pb.len() && (pb[q] == b'\n' || pb[q] == b' ' || pb[q] == b'\t') {
                q += 1;
            }
            chunk_start = q;
            p = q;
        } else {
            p = nl + 1;
        }
    }
    if chunk_start < pb.len() {
        emit_chunk(&pee[chunk_start..], &mut out);
    }

    // Restore preserved blocks
    if preserved.is_empty() {
        return out.trim().to_string();
    }
    let mut final_out = String::with_capacity(out.len() + 64);
    let ob = out.as_bytes();
    let mut oi = 0usize;
    let mut olast = 0usize;
    while oi < ob.len() {
        let Some(rel) = find_byte(&ob[oi..], b'<') else {
            break;
        };
        let lt = oi + rel;
        if out[lt..].starts_with("<wp-preserve-") {
            let num_start = lt + 13;
            let mut num_end = num_start;
            while num_end < ob.len() && ob[num_end].is_ascii_digit() {
                num_end += 1;
            }
            if num_end > num_start {
                if let Ok(p_idx) = out[num_start..num_end].parse::<usize>() {
                    let expected_suffix = format!("></wp-preserve-{p_idx}>");
                    if out[num_end..].starts_with(&expected_suffix) {
                        final_out.push_str(&out[olast..lt]);
                        if let Some(orig) = preserved.get(p_idx) {
                            final_out.push_str(orig);
                        }
                        let end = num_end + expected_suffix.len();
                        olast = end;
                        oi = end;
                        continue;
                    }
                }
            }
        }
        oi = lt + 1;
    }
    final_out.push_str(&out[olast..]);
    final_out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_roundtrips_nested_void_and_freeform_blocks() {
        let doc = r##"<p>Freeform intro</p><!-- wp:group {"align":"wide","style":{"color":{"text":"#111"}}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>Hello</p>
<!-- /wp:paragraph --><!-- wp:spacer {"height":"24px"} /--></div>
<!-- /wp:group -->"##;
        let parsed = parse_blocks_json(doc);
        let serialized = serialize_blocks_from_json(&parsed);
        assert!(serialized.contains("<p>Freeform intro</p>"));
        assert!(serialized.contains("<!-- wp:group "));
        assert!(serialized.contains("<!-- wp:spacer {\"height\":\"24px\"} /-->"));
        assert!(serialized.contains("<!-- /wp:group -->"));
    }

    #[test]
    fn injects_heading_anchors_with_dedup_and_existing_id_preservation() {
        let html = r#"<h2 id="custom">Intro</h2><h2>Overview &amp; Goals</h2><h3>Overview &amp; Goals</h3>"#;
        let packed = inject_heading_anchors_json(html);
        let (headings_json, out_html) = packed.split_once('\0').unwrap();
        let doc = parse_json(headings_json).unwrap();
        assert!(out_html.contains(r#"<h2 id="custom">Intro</h2>"#));
        assert!(out_html.contains(r#"<h2 id="overview-amp-goals">Overview &amp; Goals</h2>"#));
        assert!(out_html.contains(r#"<h3 id="overview-amp-goals-2">Overview &amp; Goals</h3>"#));
        assert_eq!(doc.root().as_array().unwrap().len(), 3);
    }

    #[test]
    fn enhances_external_links_and_lazy_images_in_single_pass() {
        let html = r#"<p><a href="https://cloudflare.com/workers" rel="sponsored">CF</a> <a href="https://example.test/about">About</a> <img src="/a.png" alt="A" /></p>"#;
        let out = enhance_links_and_images(html, "https://example.test");
        assert!(out.contains(r#"target="_blank""#));
        assert!(out.contains(r#"rel="sponsored noopener noreferrer""#));
        assert!(out.contains(r#"<a href="https://example.test/about">About</a>"#));
        assert!(out.contains(r#"loading="lazy""#));
        assert!(out.contains(r#"decoding="async""#));
    }

    #[test]
    fn wpautop_preserves_pre_and_wraps_paragraphs() {
        let raw = "Line 1\nLine 2\n\n<pre><code>a\n\nb</code></pre>\n\n<blockquote><p>Q</p></blockquote>";
        let out = wpautop(raw, true);
        assert_eq!(
            out,
            "<p>Line 1<br />\nLine 2</p>\n<pre><code>a\n\nb</code></pre>\n<blockquote><p>Q</p></blockquote>"
        );
    }
}
