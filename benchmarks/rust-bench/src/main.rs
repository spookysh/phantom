use std::env;
use std::fs;
use std::hint::black_box;
use std::path::PathBuf;
use std::time::Instant;

use phantom_core::lifecycle::{PostBundleInput, render_post_bundle};
use phantom_html::{downsize_html, html_to_plaintext};
use phantom_json::push_json_str;
use phantom_kernels::csv;
use phantom_lexical::{render_lexical_full, render_mobiledoc};
use phantom_markdown::render_markdown;

const SITE_URL: &str = "https://bench.spooky.sh";

struct BenchResult {
    id: &'static str,
    input_bytes: usize,
    output_bytes: usize,
    warmup: usize,
    iterations: usize,
    samples: usize,
    batch_size: usize,
    p50_ms: f64,
    p95_ms: f64,
    p99_ms: f64,
    mean_ms: f64,
    min_ms: f64,
    max_ms: f64,
    ops_per_sec: f64,
    mb_per_sec: f64,
    check: String,
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

fn measure<F>(
    id: &'static str,
    input_bytes: usize,
    output_bytes: usize,
    warmup: usize,
    samples: usize,
    batch_size: usize,
    check: String,
    mut f: F,
) -> BenchResult
where
    F: FnMut() -> usize,
{
    let mut acc = 0usize;
    for _ in 0..warmup {
        acc = acc.wrapping_add(black_box(f()));
    }

    let mut per_op_ms = Vec::with_capacity(samples);
    for _ in 0..samples {
        let t0 = Instant::now();
        for _ in 0..batch_size {
            acc = acc.wrapping_add(black_box(f()));
        }
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        per_op_ms.push(elapsed_ms / (batch_size as f64));
    }
    black_box(acc);

    per_op_ms.sort_by(|a, b| a.total_cmp(b));
    let sum: f64 = per_op_ms.iter().sum();
    let mean_ms = sum / (per_op_ms.len() as f64);
    let p50_ms = percentile(&per_op_ms, 0.50);
    let p95_ms = percentile(&per_op_ms, 0.95);
    let p99_ms = percentile(&per_op_ms, 0.99);
    let min_ms = per_op_ms[0];
    let max_ms = *per_op_ms.last().unwrap_or(&0.0);
    let ops_per_sec = if mean_ms > 0.0 { 1000.0 / mean_ms } else { 0.0 };
    let mb_per_sec = if mean_ms > 0.0 {
        (input_bytes as f64 / (1024.0 * 1024.0)) / (mean_ms / 1000.0)
    } else {
        0.0
    };

    BenchResult {
        id,
        input_bytes,
        output_bytes,
        warmup,
        iterations: samples * batch_size,
        samples,
        batch_size,
        p50_ms,
        p95_ms,
        p99_ms,
        mean_ms,
        min_ms,
        max_ms,
        ops_per_sec,
        mb_per_sec,
        check,
    }
}

fn read_text(dir: &PathBuf, name: &str) -> String {
    let path = dir.join(name);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()))
}

fn read_bytes(dir: &PathBuf, name: &str) -> Vec<u8> {
    let path = dir.join(name);
    fs::read(&path).unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()))
}

fn word_count(s: &str) -> usize {
    s.split_whitespace().count()
}

fn emit_json(results: &[BenchResult]) -> String {
    let mut out = String::with_capacity(results.len() * 256 + 128);
    out.push_str("{\"runtime\":\"rust-native\",\"results\":[");
    for (i, r) in results.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"id\":");
        push_json_str(&mut out, r.id);
        out.push_str(&format!(
            ",\"inputBytes\":{},\"outputBytes\":{},\"warmup\":{},\"iterations\":{},\"samples\":{},\"batchSize\":{},\"p50Ms\":{:.6},\"p95Ms\":{:.6},\"p99Ms\":{:.6},\"meanMs\":{:.6},\"minMs\":{:.6},\"maxMs\":{:.6},\"opsPerSec\":{:.2},\"mbPerSec\":{:.2},\"check\":",
            r.input_bytes,
            r.output_bytes,
            r.warmup,
            r.iterations,
            r.samples,
            r.batch_size,
            r.p50_ms,
            r.p95_ms,
            r.p99_ms,
            r.mean_ms,
            r.min_ms,
            r.max_ms,
            r.ops_per_sec,
            r.mb_per_sec,
        ));
        push_json_str(&mut out, &r.check);
        out.push('}');
    }
    out.push_str("]}");
    out
}

fn main() {
    let fixtures_dir = env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("../.cache/fixtures"));

    let lexical_small = read_text(&fixtures_dir, "lexical-small.json");
    let lexical_medium = read_text(&fixtures_dir, "lexical-medium.json");
    let lexical_large = read_text(&fixtures_dir, "lexical-large.json");
    let html_medium = read_text(&fixtures_dir, "doc-medium.html");
    let html_large = read_text(&fixtures_dir, "doc-large.html");
    let md_medium = read_text(&fixtures_dir, "doc-medium.md");
    let md_large = read_text(&fixtures_dir, "doc-large.md");
    let mobiledoc_medium = read_text(&fixtures_dir, "mobiledoc-medium.json");
    let csv_10k = read_bytes(&fixtures_dir, "members-10k.csv");
    let csv_50k = read_bytes(&fixtures_dir, "members-50k.csv");

    let mut results = Vec::new();

    // 1. Lexical JSON -> HTML (Small / Medium / Large)
    {
        let out = render_lexical_full(&lexical_small, SITE_URL);
        assert!(out.starts_with("[]\n"), "lexical_small had render errors: {}", &out[..out.len().min(120)]);
        let html = &out[3..];
        assert!(html.contains("<h1") && html.contains("<ul") && html.contains("<blockquote"));
        results.push(measure(
            "lexical_small",
            lexical_small.len(),
            html.len(),
            40,
            150,
            20,
            format!("html={}B, errs=0", html.len()),
            || render_lexical_full(black_box(&lexical_small), SITE_URL).len(),
        ));
    }
    {
        let out = render_lexical_full(&lexical_medium, SITE_URL);
        assert!(out.starts_with("[]\n"), "lexical_medium had render errors");
        let html = &out[3..];
        assert!(html.contains("kg-callout-card") && html.contains("kg-bookmark-card") && html.contains("kg-toggle-card"));
        results.push(measure(
            "lexical_medium",
            lexical_medium.len(),
            html.len(),
            30,
            150,
            5,
            format!("html={}B, cards=ok, errs=0", html.len()),
            || render_lexical_full(black_box(&lexical_medium), SITE_URL).len(),
        ));
    }
    {
        let out = render_lexical_full(&lexical_large, SITE_URL);
        assert!(out.starts_with("[]\n"), "lexical_large had render errors");
        let html = &out[3..];
        assert!(html.contains("kg-callout-card") && html.contains("kg-bookmark-card") && html.len() > 25_000);
        results.push(measure(
            "lexical_large",
            lexical_large.len(),
            html.len(),
            15,
            100,
            2,
            format!("html={}B, cards=ok, errs=0", html.len()),
            || render_lexical_full(black_box(&lexical_large), SITE_URL).len(),
        ));
    }

    // 2. Full Post Render Bundle (Lexical -> HTML + Plaintext + 50-word Excerpt + Reading Time + Media URLs)
    {
        let bundle = render_post_bundle(PostBundleInput {
            lexical: Some(lexical_medium.clone()),
            markdown: None,
            html: None,
            site_url: SITE_URL.to_string(),
            additional_images: 0,
            sandbox: false,
        })
        .expect("post_bundle_medium failed");
        let excerpt = downsize_html(&bundle.html, 50, 0);
        assert!(bundle.errors.is_empty());
        assert!(!bundle.html.is_empty() && !bundle.plaintext.is_empty() && !excerpt.is_empty());
        assert!(!bundle.media_urls.is_empty());
        let out_bytes = bundle.html.len() + bundle.plaintext.len() + excerpt.len();
        results.push(measure(
            "post_bundle_medium",
            lexical_medium.len(),
            out_bytes,
            20,
            120,
            2,
            format!(
                "html={}B, plain={}B, excerpt={}B, media={}",
                bundle.html.len(),
                bundle.plaintext.len(),
                excerpt.len(),
                bundle.media_urls.len()
            ),
            || {
                let b = render_post_bundle(PostBundleInput {
                    lexical: Some(black_box(lexical_medium.clone())),
                    markdown: None,
                    html: None,
                    site_url: SITE_URL.to_string(),
                    additional_images: 0,
                    sandbox: false,
                })
                .unwrap();
                let ex = downsize_html(&b.html, 50, 0);
                b.html.len() + b.plaintext.len() + ex.len()
            },
        ));
    }
    {
        let bundle = render_post_bundle(PostBundleInput {
            lexical: Some(lexical_large.clone()),
            markdown: None,
            html: None,
            site_url: SITE_URL.to_string(),
            additional_images: 0,
            sandbox: false,
        })
        .expect("post_bundle_large failed");
        let excerpt = downsize_html(&bundle.html, 50, 0);
        assert!(bundle.errors.is_empty());
        assert!(bundle.media_urls.len() >= 16);
        let out_bytes = bundle.html.len() + bundle.plaintext.len() + excerpt.len();
        results.push(measure(
            "post_bundle_large",
            lexical_large.len(),
            out_bytes,
            10,
            80,
            1,
            format!(
                "html={}B, plain={}B, excerpt={}B, media={}",
                bundle.html.len(),
                bundle.plaintext.len(),
                excerpt.len(),
                bundle.media_urls.len()
            ),
            || {
                let b = render_post_bundle(PostBundleInput {
                    lexical: Some(black_box(lexical_large.clone())),
                    markdown: None,
                    html: None,
                    site_url: SITE_URL.to_string(),
                    additional_images: 0,
                    sandbox: false,
                })
                .unwrap();
                let ex = downsize_html(&b.html, 50, 0);
                b.html.len() + b.plaintext.len() + ex.len()
            },
        ));
    }

    // 3. HTML -> Plaintext (Medium & Large)
    {
        let plain = html_to_plaintext(&html_medium);
        assert!(plain.contains("Engineering High-Throughput Publishing Engines"));
        assert!(!plain.contains("__bench_ignored"));
        assert!(!plain.contains(".hidden-preview"));
        results.push(measure(
            "html_to_plaintext_medium",
            html_medium.len(),
            plain.len(),
            40,
            150,
            15,
            format!("plain={}B, words={}", plain.len(), word_count(&plain)),
            || html_to_plaintext(black_box(&html_medium)).len(),
        ));
    }
    {
        let plain = html_to_plaintext(&html_large);
        assert!(plain.contains("Chapter 60"));
        assert!(!plain.contains("__bench_ignored"));
        results.push(measure(
            "html_to_plaintext_large",
            html_large.len(),
            plain.len(),
            25,
            120,
            5,
            format!("plain={}B, words={}", plain.len(), word_count(&plain)),
            || html_to_plaintext(black_box(&html_large)).len(),
        ));
    }

    // 4. HTML Downsize / 50-word Excerpt Truncation (Medium & Large)
    {
        let ex = downsize_html(&html_medium, 50, 0);
        assert!(ex.contains("<article") && ex.ends_with("</article>"));
        let wc = word_count(&html_to_plaintext(&ex));
        assert!(wc >= 45 && wc <= 55, "unexpected downsize word count: {wc}");
        results.push(measure(
            "html_downsize_medium",
            html_medium.len(),
            ex.len(),
            40,
            150,
            40,
            format!("excerpt={}B, words={wc}", ex.len()),
            || downsize_html(black_box(&html_medium), 50, 0).len(),
        ));
    }
    {
        let ex = downsize_html(&html_large, 50, 0);
        assert!(ex.contains("<article") && ex.ends_with("</article>"));
        let wc = word_count(&html_to_plaintext(&ex));
        assert!(wc >= 45 && wc <= 55, "unexpected downsize word count: {wc}");
        results.push(measure(
            "html_downsize_large",
            html_large.len(),
            ex.len(),
            40,
            150,
            40,
            format!("excerpt={}B, words={wc}", ex.len()),
            || downsize_html(black_box(&html_large), 50, 0).len(),
        ));
    }

    // 5. Markdown -> HTML (Medium & Large)
    {
        let html = render_markdown(&md_medium);
        assert!(html.contains("<h1") && html.contains("<table>") && html.contains("language-typescript"));
        results.push(measure(
            "markdown_medium",
            md_medium.len(),
            html.len(),
            25,
            120,
            5,
            format!("html={}B, tables=ok", html.len()),
            || render_markdown(black_box(&md_medium)).len(),
        ));
    }
    {
        let html = render_markdown(&md_large);
        assert!(html.contains("<h1") && html.contains("<table>") && html.len() > 50_000);
        results.push(measure(
            "markdown_large",
            md_large.len(),
            html.len(),
            10,
            80,
            1,
            format!("html={}B, tables=ok", html.len()),
            || render_markdown(black_box(&md_large)).len(),
        ));
    }

    // 6. Mobiledoc -> HTML (Medium legacy Ghost 4.x/5.x post)
    {
        let html = render_mobiledoc(&mobiledoc_medium);
        assert!(html.contains("Legacy Mobiledoc 0.3.1") && html.contains("kg-image-card") && html.contains("<pre><code"));
        results.push(measure(
            "mobiledoc_medium",
            mobiledoc_medium.len(),
            html.len(),
            30,
            150,
            10,
            format!("html={}B, cards=ok", html.len()),
            || render_mobiledoc(black_box(&mobiledoc_medium)).len(),
        ));
    }

    // 7. Member CSV Import Parsing (10,000 rows & 50,000 rows)
    {
        let parsed = csv::parse_bytes(&csv_10k);
        assert_eq!(parsed.status(), csv::STATUS_OK);
        assert_eq!(parsed.rows(), 10_001);
        results.push(measure(
            "csv_10k",
            csv_10k.len(),
            parsed.data_len(),
            10,
            80,
            1,
            format!("rows={}, data={}B", parsed.rows(), parsed.data_len()),
            || {
                let r = csv::parse_bytes(black_box(&csv_10k));
                r.rows() as usize + r.data_len()
            },
        ));
    }
    {
        let parsed = csv::parse_bytes(&csv_50k);
        assert_eq!(parsed.status(), csv::STATUS_OK);
        assert_eq!(parsed.rows(), 50_001);
        results.push(measure(
            "csv_50k",
            csv_50k.len(),
            parsed.data_len(),
            5,
            30,
            1,
            format!("rows={}, data={}B", parsed.rows(), parsed.data_len()),
            || {
                let r = csv::parse_bytes(black_box(&csv_50k));
                r.rows() as usize + r.data_len()
            },
        ));
    }

    println!("{}", emit_json(&results));
}
