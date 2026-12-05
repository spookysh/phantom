//! Fast zero-dependency Rust `theme.json` v3 selector-list scoping, CSS variable resolution,
//! and fluid typography `clamp()` calculator (`crates/wp-theme-css`).

use spooky_simd::find_byte;

/// Converts `camelCase` / `snake_case` to CSS `kebab-case`.
pub fn camel_to_kebab(input: &str) -> String {
    let bytes = input.as_bytes();
    let n = bytes.len();
    let mut out = String::with_capacity(n + 8);
    for i in 0..n {
        let b = bytes[i];
        if b == b'_' {
            out.push('-');
            continue;
        }
        if b.is_ascii_uppercase() {
            if i > 0 {
                let prev = bytes[i - 1];
                let next_is_lower = i + 1 < n && bytes[i + 1].is_ascii_lowercase();
                if prev.is_ascii_lowercase()
                    || prev.is_ascii_digit()
                    || (prev.is_ascii_uppercase() && next_is_lower)
                {
                    out.push('-');
                }
            }
            out.push(b.to_ascii_lowercase() as char);
        } else {
            out.push(b as char);
        }
    }
    out
}

pub fn sanitize_css_slug(slug: &str) -> String {
    let kebab = camel_to_kebab(slug);
    let mut out = String::with_capacity(kebab.len());
    for b in kebab.bytes() {
        if b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' {
            out.push(b as char);
        } else {
            out.push('-');
        }
    }
    out
}

/// Resolves WordPress `var:preset|color|accent-1` into `var(--wp--preset--color--accent-1)`.
pub fn resolve_wp_css_var(value: &str) -> String {
    let trimmed = value.trim();
    if let Some(rest) = trimmed.strip_prefix("var:") {
        if !rest.contains(' ') {
            let mut out = String::with_capacity(rest.len() + 12);
            out.push_str("var(--wp--");
            for (i, part) in rest.split('|').enumerate() {
                if i > 0 {
                    out.push_str("--");
                }
                out.push_str(&sanitize_css_slug(part));
            }
            out.push(')');
            return out;
        }
    }
    if !trimmed.contains("var:") {
        return String::from(trimmed);
    }

    let bytes = trimmed.as_bytes();
    let mut out = String::with_capacity(trimmed.len() + 16);
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i..].starts_with(b"var:") {
            let path_start = i + 4;
            let mut j = path_start;
            while j < bytes.len()
                && (bytes[j].is_ascii_alphanumeric()
                    || matches!(bytes[j], b'_' | b'|' | b'.' | b'-'))
            {
                j += 1;
            }
            if j > path_start {
                out.push_str("var(--wp--");
                for (pi, part) in trimmed[path_start..j].split('|').enumerate() {
                    if pi > 0 {
                        out.push_str("--");
                    }
                    out.push_str(&sanitize_css_slug(part));
                }
                out.push(')');
                i = j;
                continue;
            }
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

/// Splits a comma-separated CSS selector list while respecting nested `(...)` and `[...]`.
pub fn split_top_level_selectors(selector_list: &str) -> Vec<&str> {
    let bytes = selector_list.as_bytes();
    let mut parts = Vec::new();
    let mut depth = 0u32;
    let mut start = 0usize;

    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'(' | b'[' => depth += 1,
            b')' | b']' => depth = depth.saturating_sub(1),
            b',' if depth == 0 => {
                let piece = selector_list[start..i].trim();
                if !piece.is_empty() {
                    parts.push(piece);
                }
                start = i + 1;
            }
            _ => {}
        }
    }
    let tail = selector_list[start..].trim();
    if !tail.is_empty() {
        parts.push(tail);
    }
    parts
}

/// Appends `suffix` (e.g., `.is-style-text-annotation`, `:hover`) to every top-level selector in `selector_list`.
pub fn append_suffix_to_selector_list(selector_list: &str, suffix: &str) -> String {
    let parts = split_top_level_selectors(selector_list);
    let mut out = String::with_capacity(selector_list.len() + parts.len() * (suffix.len() + 2));
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            out.push_str(", ");
        }
        out.push_str(part);
        out.push_str(suffix);
    }
    out
}

/// Computes the Cartesian descendant combination of `parent_list` and `child_list`.
pub fn combine_descendant_selectors(parent_list: &str, child_list: &str) -> String {
    let parents = split_top_level_selectors(parent_list);
    let children = split_top_level_selectors(child_list);
    let mut out = String::with_capacity(
        parents.len() * children.len() * 24 + parent_list.len() + child_list.len(),
    );
    let mut first = true;
    for p in &parents {
        for c in &children {
            if !first {
                out.push_str(", ");
            }
            out.push_str(p);
            out.push(' ');
            out.push_str(c);
            first = false;
        }
    }
    out
}

/// Scopes raw custom CSS (supporting `&` parent substitution and comma-separated selector lists).
pub fn scope_raw_css(selector: &str, raw_css: &str) -> String {
    let trimmed = raw_css.trim();
    let bytes = trimmed.as_bytes();
    if find_byte(bytes, b'{').is_none() {
        let mut out = String::with_capacity(selector.len() + trimmed.len() + 2);
        out.push_str(selector);
        out.push('{');
        out.push_str(trimmed);
        out.push('}');
        return out;
    }

    let sel_parts = split_top_level_selectors(selector);
    let mut out = String::with_capacity(trimmed.len() + selector.len() * 2);
    let mut i = 0usize;

    while i < bytes.len() {
        let Some(open_rel) = find_byte(&bytes[i..], b'{') else {
            out.push_str(&trimmed[i..]);
            break;
        };
        let open_pos = i + open_rel;
        let prelude = &trimmed[i..open_pos];
        let Some(close_rel) = find_byte(&bytes[open_pos + 1..], b'}') else {
            out.push_str(&trimmed[i..]);
            break;
        };
        let close_pos = open_pos + 1 + close_rel;
        let body = &trimmed[open_pos + 1..close_pos];

        let prelude_parts = split_top_level_selectors(prelude);
        for (pi, part) in prelude_parts.iter().enumerate() {
            if pi > 0 {
                out.push_str(", ");
            }
            if part.contains('&') {
                for (si, s) in sel_parts.iter().enumerate() {
                    if si > 0 {
                        out.push_str(", ");
                    }
                    out.push_str(&part.replace('&', s));
                }
            } else {
                out.push_str(&combine_descendant_selectors(selector, part));
            }
        }
        out.push('{');
        out.push_str(body);
        out.push('}');
        i = close_pos + 1;
    }
    out
}

fn parse_css_unit_to_rem(raw: &str) -> Option<f64> {
    let t = raw.trim();
    if let Some(v) = t.strip_suffix("rem") {
        v.parse::<f64>().ok()
    } else if let Some(v) = t.strip_suffix("em") {
        v.parse::<f64>().ok()
    } else if let Some(v) = t.strip_suffix("px") {
        v.parse::<f64>().ok().map(|px| px / 16.0)
    } else {
        None
    }
}

fn format_trimmed_fixed(val: f64, decimals: usize) -> String {
    let factor = match decimals {
        3 => 1_000.0,
        _ => 10_000.0,
    };
    let rounded = (val * factor).round() / factor;
    let s = if decimals == 3 {
        format!("{rounded:.3}")
    } else {
        format!("{rounded:.4}")
    };
    let trimmed = s.trim_end_matches('0').trim_end_matches('.');
    if trimmed == "-0" {
        String::from("0")
    } else {
        String::from(trimmed)
    }
}

/// Computes WordPress fluid typography `clamp(min, preferred, max)`.
pub fn compute_fluid_font_size(
    size: &str,
    min_override: Option<&str>,
    max_override: Option<&str>,
    min_vw: &str,
    max_vw: &str,
    min_font_size: &str,
) -> String {
    if size.contains("clamp(") {
        return String::from(size);
    }
    let max_raw = max_override.unwrap_or(size);
    let Some(max_rem) = parse_css_unit_to_rem(max_raw) else {
        return String::from(size);
    };

    let min_rem = if let Some(mo) = min_override {
        let Some(r) = parse_css_unit_to_rem(mo) else {
            return String::from(size);
        };
        r
    } else {
        let min_bound = parse_css_unit_to_rem(min_font_size).unwrap_or(0.875);
        if max_rem <= min_bound {
            return String::from(size);
        }
        let scale_factor = 1.0 - (0.75 * max_rem.ln()).clamp(0.1, 0.5);
        let computed = ((max_rem * scale_factor) * 10_000.0).round() / 10_000.0;
        computed.max(min_bound)
    };

    if min_rem >= max_rem {
        return format!("{}rem", format_trimmed_fixed(min_rem, 4));
    }

    let min_vw_rem = parse_css_unit_to_rem(min_vw).unwrap_or(20.0);
    let max_vw_rem = parse_css_unit_to_rem(max_vw).unwrap_or(100.0);
    if max_vw_rem <= min_vw_rem {
        return format!("{}rem", format_trimmed_fixed(max_rem, 4));
    }

    let slope = (max_rem - min_rem) / (max_vw_rem - min_vw_rem);
    let intercept = min_rem - slope * min_vw_rem;
    let vw_part = format!("{}vw", format_trimmed_fixed(slope * 100.0, 3));
    let min_str = format!("{}rem", format_trimmed_fixed(min_rem, 4));
    let max_str = format!("{}rem", format_trimmed_fixed(max_rem, 4));

    let preferred = if intercept >= 0.0 {
        format!("{}rem + {vw_part}", format_trimmed_fixed(intercept, 4))
    } else {
        format!("{vw_part} - {}rem", format_trimmed_fixed(intercept.abs(), 4))
    };

    format!("clamp({min_str}, {preferred}, {max_str})")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_comma_separated_selectors_without_leaking_bare_headings() {
        let out = append_suffix_to_selector_list("h1, h2, h3, h4, h5, h6", ".is-style-text-annotation");
        assert_eq!(
            out,
            "h1.is-style-text-annotation, h2.is-style-text-annotation, h3.is-style-text-annotation, h4.is-style-text-annotation, h5.is-style-text-annotation, h6.is-style-text-annotation"
        );
    }

    #[test]
    fn scopes_raw_css_with_ampersand_and_descendant_combinators() {
        let scoped = scope_raw_css(
            "h1.is-style-pill, h2.is-style-pill",
            "&:hover { opacity: 0.8; } span { font-weight: 700; }",
        );
        assert!(scoped.contains("h1.is-style-pill:hover, h2.is-style-pill:hover{ opacity: 0.8; }"));
        assert!(scoped.contains("h1.is-style-pill span, h2.is-style-pill span{ font-weight: 700; }"));
    }

    #[test]
    fn resolves_wp_css_vars_and_fluid_clamp() {
        assert_eq!(
            resolve_wp_css_var("var:preset|color|accent-1"),
            "var(--wp--preset--color--accent-1)"
        );
        let clamp = compute_fluid_font_size("2rem", Some("1.5rem"), Some("2.5rem"), "320px", "1600px", "14px");
        assert!(clamp.starts_with("clamp(1.5rem, "));
        assert!(clamp.ends_with(", 2.5rem)"));
    }
}
