//! Zero-dependency byte-exact PHP `serialize()` / `unserialize()` / `maybe_serialize()` / `is_serialized()` codec.
//!
//! PHP `O:...` objects and `C:...` custom-serialized objects are parsed strictly as inert opaque data
//! (zero class instantiation, zero code execution) and round-trip faithfully.

use spooky_json::{JsonRef, parse_json, push_json_str};

const MAX_NESTING_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq)]
pub enum PhpKey {
    Int(i64),
    Str(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum PhpValue {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(Vec<u8>),
    Array(Vec<(PhpKey, PhpValue)>),
    /// Inert opaque PHP object (`O:<len>:"<class>":<count>:{...}`).
    Object {
        class_name: Vec<u8>,
        properties: Vec<(Vec<u8>, PhpValue)>,
    },
    /// Inert opaque PHP custom-serialized object (`C:<len>:"<class>":<len>:{<bytes>}`).
    CustomObject {
        class_name: Vec<u8>,
        raw_data: Vec<u8>,
    },
}

// ---- Byte-exact PHP serialize() ----

pub fn serialize(value: &PhpValue) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    write_php_value(value, &mut out);
    out
}

pub fn serialize_to_string(value: &PhpValue) -> String {
    String::from_utf8_lossy(&serialize(value)).into_owned()
}

fn write_php_str(bytes: &[u8], out: &mut Vec<u8>) {
    out.extend_from_slice(b"s:");
    out.extend_from_slice(bytes.len().to_string().as_bytes());
    out.extend_from_slice(b":\"");
    out.extend_from_slice(bytes);
    out.extend_from_slice(b"\";");
}

fn write_php_value(value: &PhpValue, out: &mut Vec<u8>) {
    match value {
        PhpValue::Null => out.extend_from_slice(b"N;"),
        PhpValue::Bool(b) => out.extend_from_slice(if *b { b"b:1;" } else { b"b:0;" }),
        PhpValue::Int(n) => {
            out.extend_from_slice(b"i:");
            out.extend_from_slice(n.to_string().as_bytes());
            out.push(b';');
        }
        PhpValue::Float(f) => {
            out.extend_from_slice(b"d:");
            if f.is_nan() {
                out.extend_from_slice(b"NAN");
            } else if f.is_infinite() {
                out.extend_from_slice(if f.is_sign_positive() { b"INF" } else { b"-INF" });
            } else {
                out.extend_from_slice(f.to_string().as_bytes());
            }
            out.push(b';');
        }
        PhpValue::Str(bytes) => write_php_str(bytes, out),
        PhpValue::Array(entries) => {
            out.extend_from_slice(b"a:");
            out.extend_from_slice(entries.len().to_string().as_bytes());
            out.extend_from_slice(b":{");
            for (k, v) in entries {
                match k {
                    PhpKey::Int(n) => {
                        out.extend_from_slice(b"i:");
                        out.extend_from_slice(n.to_string().as_bytes());
                        out.push(b';');
                    }
                    PhpKey::Str(s) => write_php_str(s, out),
                }
                write_php_value(v, out);
            }
            out.push(b'}');
        }
        PhpValue::Object { class_name, properties } => {
            out.extend_from_slice(b"O:");
            out.extend_from_slice(class_name.len().to_string().as_bytes());
            out.extend_from_slice(b":\"");
            out.extend_from_slice(class_name);
            out.extend_from_slice(b"\":");
            out.extend_from_slice(properties.len().to_string().as_bytes());
            out.extend_from_slice(b":{");
            for (k, v) in properties {
                write_php_str(k, out);
                write_php_value(v, out);
            }
            out.push(b'}');
        }
        PhpValue::CustomObject { class_name, raw_data } => {
            out.extend_from_slice(b"C:");
            out.extend_from_slice(class_name.len().to_string().as_bytes());
            out.extend_from_slice(b":\"");
            out.extend_from_slice(class_name);
            out.extend_from_slice(b"\":");
            out.extend_from_slice(raw_data.len().to_string().as_bytes());
            out.extend_from_slice(b":{");
            out.extend_from_slice(raw_data);
            out.push(b'}');
        }
    }
}

// ---- Byte-exact PHP unserialize() ----

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
    seen: Vec<PhpValue>,
}

impl<'a> Parser<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self {
            bytes,
            pos: 0,
            seen: Vec::new(),
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn expect(&mut self, expected: u8) -> Result<(), String> {
        match self.peek() {
            Some(b) if b == expected => {
                self.pos += 1;
                Ok(())
            }
            Some(b) => Err(format!(
                "expected '{}' at byte {}, got '{}'",
                expected as char, self.pos, b as char
            )),
            None => Err(format!("unexpected EOF expecting '{}'", expected as char)),
        }
    }

    fn read_until(&mut self, delim: u8) -> Result<&'a [u8], String> {
        let start = self.pos;
        while self.pos < self.bytes.len() && self.bytes[self.pos] != delim {
            self.pos += 1;
        }
        if self.pos >= self.bytes.len() {
            return Err(format!("unexpected EOF searching for '{}'", delim as char));
        }
        let slice = &self.bytes[start..self.pos];
        self.pos += 1; // consume delim
        Ok(slice)
    }

    fn read_usize(&mut self, delim: u8) -> Result<usize, String> {
        let raw = self.read_until(delim)?;
        let s = core::str::from_utf8(raw).map_err(|_| "invalid UTF-8 length".to_string())?;
        s.parse::<usize>()
            .map_err(|_| format!("invalid length '{s}'"))
    }

    fn read_exact(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or_else(|| "byte length overflow".to_string())?;
        if end > self.bytes.len() {
            return Err("unexpected EOF reading byte payload".to_string());
        }
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_quoted_string_body(&mut self) -> Result<Vec<u8>, String> {
        let len = self.read_usize(b':')?;
        self.expect(b'"')?;
        let data = self.read_exact(len)?.to_vec();
        self.expect(b'"')?;
        Ok(data)
    }

    fn parse_key(&mut self) -> Result<PhpKey, String> {
        let tag = self.peek().ok_or_else(|| "unexpected EOF reading key".to_string())?;
        self.pos += 1;
        match tag {
            b'i' => {
                self.expect(b':')?;
                let raw = self.read_until(b';')?;
                let s = core::str::from_utf8(raw).map_err(|_| "invalid int key".to_string())?;
                let n = s.parse::<i64>().map_err(|_| format!("invalid int key '{s}'"))?;
                Ok(PhpKey::Int(n))
            }
            b's' => {
                self.expect(b':')?;
                let bytes = self.read_quoted_string_body()?;
                self.expect(b';')?;
                Ok(PhpKey::Str(bytes))
            }
            other => Err(format!("invalid array key type '{}'", other as char)),
        }
    }

    fn parse_value(&mut self, depth: usize) -> Result<PhpValue, String> {
        if depth > MAX_NESTING_DEPTH {
            return Err("maximum PHP unserialize nesting depth exceeded".to_string());
        }
        let tag = self.peek().ok_or_else(|| "unexpected EOF reading value".to_string())?;
        self.pos += 1;
        let val = match tag {
            b'N' => {
                self.expect(b';')?;
                PhpValue::Null
            }
            b'b' => {
                self.expect(b':')?;
                let raw = self.read_until(b';')?;
                match raw {
                    b"0" => PhpValue::Bool(false),
                    b"1" => PhpValue::Bool(true),
                    _ => return Err("invalid boolean value".to_string()),
                }
            }
            b'i' => {
                self.expect(b':')?;
                let raw = self.read_until(b';')?;
                let s = core::str::from_utf8(raw).map_err(|_| "invalid int UTF-8".to_string())?;
                let n = s.parse::<i64>().map_err(|_| format!("invalid int '{s}'"))?;
                PhpValue::Int(n)
            }
            b'd' => {
                self.expect(b':')?;
                let raw = self.read_until(b';')?;
                let s = core::str::from_utf8(raw).map_err(|_| "invalid float UTF-8".to_string())?;
                let f = match s {
                    "INF" => f64::INFINITY,
                    "-INF" => f64::NEG_INFINITY,
                    "NAN" => f64::NAN,
                    _ => s.parse::<f64>().map_err(|_| format!("invalid float '{s}'"))?,
                };
                PhpValue::Float(f)
            }
            b's' => {
                self.expect(b':')?;
                let data = self.read_quoted_string_body()?;
                self.expect(b';')?;
                PhpValue::Str(data)
            }
            b'a' => {
                self.expect(b':')?;
                let count = self.read_usize(b':')?;
                self.expect(b'{')?;
                let slot_idx = self.seen.len();
                self.seen.push(PhpValue::Null);
                let mut entries = Vec::with_capacity(count.min(1024));
                for _ in 0..count {
                    let k = self.parse_key()?;
                    let v = self.parse_value(depth + 1)?;
                    entries.push((k, v));
                }
                self.expect(b'}')?;
                let arr = PhpValue::Array(entries);
                self.seen[slot_idx] = arr.clone();
                return Ok(arr);
            }
            b'O' => {
                self.expect(b':')?;
                let class_name = self.read_quoted_string_body()?;
                self.expect(b':')?;
                let count = self.read_usize(b':')?;
                self.expect(b'{')?;
                let slot_idx = self.seen.len();
                self.seen.push(PhpValue::Null);
                let mut properties = Vec::with_capacity(count.min(1024));
                for _ in 0..count {
                    let k = match self.parse_key()? {
                        PhpKey::Str(s) => s,
                        PhpKey::Int(n) => n.to_string().into_bytes(),
                    };
                    let v = self.parse_value(depth + 1)?;
                    properties.push((k, v));
                }
                self.expect(b'}')?;
                let obj = PhpValue::Object { class_name, properties };
                self.seen[slot_idx] = obj.clone();
                return Ok(obj);
            }
            b'C' => {
                self.expect(b':')?;
                let class_name = self.read_quoted_string_body()?;
                self.expect(b':')?;
                let data_len = self.read_usize(b':')?;
                self.expect(b'{')?;
                let raw_data = self.read_exact(data_len)?.to_vec();
                self.expect(b'}')?;
                PhpValue::CustomObject { class_name, raw_data }
            }
            b'r' | b'R' => {
                self.expect(b':')?;
                let idx = self.read_usize(b';')?;
                if idx == 0 || idx > self.seen.len() {
                    return Err(format!("invalid PHP back-reference index {idx}"));
                }
                self.seen[idx - 1].clone()
            }
            other => return Err(format!("unsupported PHP serialize token '{}'", other as char)),
        };
        self.seen.push(val.clone());
        Ok(val)
    }
}

pub fn unserialize(bytes: &[u8]) -> Result<PhpValue, String> {
    let mut parser = Parser::new(bytes);
    let val = parser.parse_value(0)?;
    if parser.pos != bytes.len() {
        return Err(format!(
            "trailing {} bytes after PHP value",
            bytes.len() - parser.pos
        ));
    }
    Ok(val)
}

// ---- WordPress is_serialized() / maybe_serialize() / maybe_unserialize() ----

/// Exact WordPress `is_serialized($data, $strict = true)` predicate.
pub fn is_serialized(data: &str, strict: bool) -> bool {
    let trimmed = data.trim();
    if trimmed == "N;" {
        return true;
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() < 4 || bytes[1] != b':' {
        return false;
    }
    if strict {
        let last = bytes[bytes.len() - 1];
        if last != b';' && last != b'}' {
            return false;
        }
    } else {
        let semi = trimmed.find(';');
        let brace = trimmed.find('}');
        if semi.is_none() && brace.is_none() {
            return false;
        }
        if let Some(s) = semi {
            if s < 3 {
                return false;
            }
        }
        if let Some(b) = brace {
            if b < 4 {
                return false;
            }
        }
    }
    match bytes[0] {
        b's' => {
            if strict {
                if bytes.len() < 6 || bytes[bytes.len() - 2] != b'"' {
                    return false;
                }
            } else if !trimmed.contains('"') {
                return false;
            }
            // Verify digit length right after "s:"
            let rest = &bytes[2..];
            let colon = rest.iter().position(|&c| c == b':');
            matches!(colon, Some(pos) if pos > 0 && rest[..pos].iter().all(|c| c.is_ascii_digit()))
        }
        b'a' | b'O' | b'E' => {
            // Must start with `a:<digits>:` or `O:<digits>:`
            let rest = &bytes[2..];
            let colon = rest.iter().position(|&c| c == b':');
            matches!(colon, Some(pos) if pos > 0 && rest[..pos].iter().all(|c| c.is_ascii_digit()))
        }
        b'b' => {
            if strict {
                trimmed == "b:0;" || trimmed == "b:1;"
            } else {
                trimmed.starts_with("b:0;") || trimmed.starts_with("b:1;")
            }
        }
        b'i' => {
            let end = if strict { bytes.len() - 1 } else { trimmed.find(';').unwrap_or(0) };
            if end <= 2 {
                return false;
            }
            let num = &trimmed[2..end];
            num.parse::<i64>().is_ok()
        }
        b'd' => {
            let end = if strict { bytes.len() - 1 } else { trimmed.find(';').unwrap_or(0) };
            if end <= 2 {
                return false;
            }
            let num = &trimmed[2..end];
            matches!(num, "INF" | "-INF" | "NAN") || num.parse::<f64>().is_ok()
        }
        _ => false,
    }
}

// ---- JSON <-> PhpValue Bridge (for WASM / TypeScript) ----

fn is_sequential_array(entries: &[(PhpKey, PhpValue)]) -> bool {
    for (idx, (k, _)) in entries.iter().enumerate() {
        match k {
            PhpKey::Int(n) if *n == idx as i64 => {}
            _ => return false,
        }
    }
    true
}

fn push_php_value_json(value: &PhpValue, out: &mut String) {
    match value {
        PhpValue::Null => out.push_str("null"),
        PhpValue::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        PhpValue::Int(n) => out.push_str(&n.to_string()),
        PhpValue::Float(f) => {
            if f.is_finite() {
                out.push_str(&f.to_string());
            } else {
                out.push_str("null");
            }
        }
        PhpValue::Str(bytes) => {
            let s = String::from_utf8_lossy(bytes);
            push_json_str(out, &s);
        }
        PhpValue::Array(entries) => {
            if is_sequential_array(entries) {
                out.push('[');
                for (i, (_, v)) in entries.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    push_php_value_json(v, out);
                }
                out.push(']');
            } else {
                out.push('{');
                for (i, (k, v)) in entries.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    match k {
                        PhpKey::Int(n) => push_json_str(out, &n.to_string()),
                        PhpKey::Str(s) => {
                            let ks = String::from_utf8_lossy(s);
                            push_json_str(out, &ks);
                        }
                    }
                    out.push(':');
                    push_php_value_json(v, out);
                }
                out.push('}');
            }
        }
        PhpValue::Object { class_name, properties } => {
            out.push_str("{\"__php_object__\":true,\"class\":");
            push_json_str(out, &String::from_utf8_lossy(class_name));
            out.push_str(",\"properties\":{");
            for (i, (k, v)) in properties.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_json_str(out, &String::from_utf8_lossy(k));
                out.push(':');
                push_php_value_json(v, out);
            }
            out.push_str("}}");
        }
        PhpValue::CustomObject { class_name, raw_data } => {
            out.push_str("{\"__php_custom_object__\":true,\"class\":");
            push_json_str(out, &String::from_utf8_lossy(class_name));
            out.push_str(",\"raw\":");
            push_json_str(out, &String::from_utf8_lossy(raw_data));
            out.push('}');
        }
    }
}

fn json_ref_to_php_value(val: JsonRef<'_, '_>) -> PhpValue {
    if val.is_null() {
        return PhpValue::Null;
    }
    if let Some(b) = val.as_bool() {
        return PhpValue::Bool(b);
    }
    if let Some(i) = val.as_i64() {
        return PhpValue::Int(i);
    }
    if let Some(f) = val.as_f64() {
        return PhpValue::Float(f);
    }
    if let Some(s) = val.as_str() {
        return PhpValue::Str(s.as_bytes().to_vec());
    }
    if let Some(arr) = val.as_array() {
        let mut entries = Vec::with_capacity(arr.len());
        for (idx, item) in arr.iter().enumerate() {
            entries.push((PhpKey::Int(idx as i64), json_ref_to_php_value(item)));
        }
        return PhpValue::Array(entries);
    }
    if let Some(obj) = val.as_object() {
        if val.get("__php_object__").and_then(|v| v.as_bool()) == Some(true) {
            if let (Some(cn), Some(props)) = (
                val.get("class").and_then(|v| v.as_str()),
                val.get("properties").and_then(|v| v.as_object()),
            ) {
                let properties = props
                    .iter()
                    .map(|(pk, pv)| (pk.as_bytes().to_vec(), json_ref_to_php_value(pv)))
                    .collect();
                return PhpValue::Object {
                    class_name: cn.as_bytes().to_vec(),
                    properties,
                };
            }
        }
        if val.get("__php_custom_object__").and_then(|v| v.as_bool()) == Some(true) {
            if let (Some(cn), Some(raw)) = (
                val.get("class").and_then(|v| v.as_str()),
                val.get("raw").and_then(|v| v.as_str()),
            ) {
                return PhpValue::CustomObject {
                    class_name: cn.as_bytes().to_vec(),
                    raw_data: raw.as_bytes().to_vec(),
                };
            }
        }

        let mut entries = Vec::with_capacity(obj.len());
        for (k, v) in obj.iter() {
            let key = if let Ok(i) = k.parse::<i64>() {
                if i.to_string() == k {
                    PhpKey::Int(i)
                } else {
                    PhpKey::Str(k.as_bytes().to_vec())
                }
            } else {
                PhpKey::Str(k.as_bytes().to_vec())
            };
            entries.push((key, json_ref_to_php_value(v)));
        }
        return PhpValue::Array(entries);
    }
    PhpValue::Null
}

pub fn serialize_from_json(json: &str) -> Result<String, String> {
    let doc = parse_json(json).ok_or_else(|| "invalid JSON".to_string())?;
    let php_val = json_ref_to_php_value(doc.root());
    Ok(serialize_to_string(&php_val))
}

pub fn unserialize_to_json(input: &str) -> Result<String, String> {
    let php_val = unserialize(input.as_bytes())?;
    let mut out = String::with_capacity(input.len());
    push_php_value_json(&php_val, &mut out);
    Ok(out)
}

/// WordPress `maybe_serialize` for JSON input:
/// - JSON arrays/objects -> PHP serialized string
/// - JSON strings that are already `is_serialized(s, false)` -> double-serialized PHP string
/// - Other scalars (string/number/bool/null) -> plain string representation
pub fn maybe_serialize_json(json: &str) -> Result<String, String> {
    let doc = parse_json(json).ok_or_else(|| "invalid JSON".to_string())?;
    let root = doc.root();
    if root.as_array().is_some() || root.is_object() {
        let php_val = json_ref_to_php_value(root);
        return Ok(serialize_to_string(&php_val));
    }
    if let Some(s) = root.as_str() {
        if is_serialized(s, false) {
            return Ok(serialize_to_string(&PhpValue::Str(s.as_bytes().to_vec())));
        }
        return Ok(s.to_string());
    }
    if root.is_null() {
        return Ok(String::new());
    }
    if let Some(b) = root.as_bool() {
        return Ok(if b { "1".to_string() } else { String::new() });
    }
    if let Some(i) = root.as_i64() {
        return Ok(i.to_string());
    }
    if let Some(f) = root.as_f64() {
        return Ok(f.to_string());
    }
    Ok(String::new())
}

/// WordPress `maybe_unserialize`: if `is_serialized(data, true)` parses into JSON, otherwise returns JSON string.
pub fn maybe_unserialize_to_json(data: &str) -> Result<String, String> {
    if is_serialized(data, true) {
        if let Ok(json) = unserialize_to_json(data) {
            return Ok(json);
        }
    }
    let mut out = String::with_capacity(data.len() + 2);
    push_json_str(&mut out, data);
    Ok(out)
}

fn replace_bytes(haystack: &[u8], from: &[u8], to: &[u8]) -> (Vec<u8>, usize) {
    if from.is_empty() || haystack.len() < from.len() {
        return (haystack.to_vec(), 0);
    }
    let mut out = Vec::with_capacity(haystack.len());
    let mut count = 0usize;
    let mut i = 0usize;
    while i <= haystack.len().saturating_sub(from.len()) {
        if &haystack[i..i + from.len()] == from {
            out.extend_from_slice(to);
            count += 1;
            i += from.len();
        } else {
            out.push(haystack[i]);
            i += 1;
        }
    }
    while i < haystack.len() {
        out.push(haystack[i]);
        i += 1;
    }
    (out, count)
}

fn rewrite_php_value(val: &mut PhpValue, from: &[u8], to: &[u8]) -> usize {
    match val {
        PhpValue::Str(bytes) => {
            let (replaced, count) = replace_bytes(bytes, from, to);
            if count > 0 {
                *bytes = replaced;
            }
            count
        }
        PhpValue::Array(entries) => {
            let mut total = 0usize;
            for (k, v) in entries.iter_mut() {
                if let PhpKey::Str(kb) = k {
                    let (replaced, count) = replace_bytes(kb, from, to);
                    if count > 0 {
                        *kb = replaced;
                        total += count;
                    }
                }
                total += rewrite_php_value(v, from, to);
            }
            total
        }
        PhpValue::Object { properties, .. } => {
            let mut total = 0usize;
            for (_, v) in properties.iter_mut() {
                total += rewrite_php_value(v, from, to);
            }
            total
        }
        _ => 0,
    }
}

/// Length-safe URL/substring rewriter for PHP-serialized strings (or plain strings if not serialized).
///
/// Recalculates exact `s:<byte_len>:"...";` prefixes so serialized PHP options/postmeta never corrupt
/// when `from` and `to` have different byte lengths.
pub fn rewrite_urls_in_serialized(data: &str, from: &str, to: &str) -> (String, usize) {
    if from.is_empty() || from == to {
        return (data.to_string(), 0);
    }
    if is_serialized(data, true) {
        if let Ok(mut parsed) = unserialize(data.as_bytes()) {
            let count = rewrite_php_value(&mut parsed, from.as_bytes(), to.as_bytes());
            if count == 0 {
                return (data.to_string(), 0);
            }
            return (serialize_to_string(&parsed), count);
        }
    }
    let (bytes, count) = replace_bytes(data.as_bytes(), from.as_bytes(), to.as_bytes());
    if count == 0 {
        (data.to_string(), 0)
    } else {
        (String::from_utf8_lossy(&bytes).into_owned(), count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrite_urls_preserves_php_byte_lengths() {
        let input = r#"a:2:{s:4:"home";s:23:"https://old.example.com";s:6:"nested";a:1:{i:0;s:31:"https://old.example.com/img.png";}}"#;
        let (out, count) =
            rewrite_urls_in_serialized(input, "https://old.example.com", "https://new-domain.spooky.host");
        assert_eq!(count, 2);
        assert!(is_serialized(&out, true));
        let json = unserialize_to_json(&out).expect("must re-parse cleanly");
        assert!(json.contains("https://new-domain.spooky.host/img.png"));
    }

    #[test]
    fn byte_exact_utf8_and_wp_roles() {
        // WordPress wp_capabilities serialized value
        let roles = r#"a:1:{s:13:"administrator";b:1;}"#;
        assert!(is_serialized(roles, true));
        let parsed = unserialize(roles.as_bytes()).unwrap();
        assert_eq!(serialize_to_string(&parsed), roles);
        assert_eq!(unserialize_to_json(roles).unwrap(), r#"{"administrator":true}"#);

        // Multi-byte UTF-8 counts UTF-8 BYTES, not chars ("日本語" = 9 bytes)
        let utf8_ser = r#"s:9:"日本語";"#;
        assert!(is_serialized(utf8_ser, true));
        let parsed_utf8 = unserialize(utf8_ser.as_bytes()).unwrap();
        assert_eq!(parsed_utf8, PhpValue::Str("日本語".as_bytes().to_vec()));
        assert_eq!(serialize_to_string(&parsed_utf8), utf8_ser);
    }

    #[test]
    fn inert_opaque_php_objects() {
        let obj_ser = r#"O:8:"stdClass":2:{s:4:"name";s:9:"WordPress";s:5:"major";i:7;}"#;
        assert!(is_serialized(obj_ser, true));
        let val = unserialize(obj_ser.as_bytes()).unwrap();
        assert_eq!(serialize_to_string(&val), obj_ser);

        let as_json = unserialize_to_json(obj_ser).unwrap();
        assert!(as_json.contains("\"__php_object__\":true"));
        assert!(as_json.contains("\"class\":\"stdClass\""));
        let back = serialize_from_json(&as_json).unwrap();
        assert_eq!(back, obj_ser);
    }

    #[test]
    fn maybe_serialize_double_serializes_serialized_strings() {
        let already = r#""a:1:{s:1:\"a\";i:1;}""#;
        let out = maybe_serialize_json(already).unwrap();
        assert_eq!(out, r#"s:18:"a:1:{s:1:"a";i:1;}";"#);

        let plain = r#""hello world""#;
        assert_eq!(maybe_serialize_json(plain).unwrap(), "hello world");

        let arr = r#"["twentytwentyfive","twentytwentyfour"]"#;
        assert_eq!(
            maybe_serialize_json(arr).unwrap(),
            r#"a:2:{i:0;s:16:"twentytwentyfive";i:1;s:16:"twentytwentyfour";}"#
        );
    }

    #[test]
    fn wp_attachment_metadata_roundtrip() {
        let meta = r#"a:4:{s:5:"width";i:1200;s:6:"height";i:800;s:4:"file";s:18:"2026/12/sample.jpg";s:5:"sizes";a:1:{s:9:"thumbnail";a:4:{s:4:"file";s:22:"sample-150x150.jpg";s:5:"width";i:150;s:6:"height";i:150;s:9:"mime-type";s:10:"image/jpeg";}}}"#;
        // Fix string length for sample-150x150.jpg = 18 bytes
        let meta_exact = meta.replace("s:22:\"sample-150x150.jpg\"", "s:18:\"sample-150x150.jpg\"");
        let json = unserialize_to_json(&meta_exact).unwrap();
        let re = serialize_from_json(&json).unwrap();
        assert_eq!(re, meta_exact);
    }
}
