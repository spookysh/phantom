import { performance } from "node:perf_hooks"

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.round((sorted.length - 1) * p))
  return sorted[idx]
}

/**
 * Synchronous microbenchmark harness with explicit warmup, batched sampling
 * (to avoid timer quantization on sub-millisecond ops), and p50/p95/p99/mean stats.
 */
export function measureSync({ id, inputBytes, outputBytes, warmup, samples, batchSize, check, fn }) {
  let sink = 0
  for (let i = 0; i < warmup; i++) {
    sink = (sink + fn()) | 0
  }

  const perOpMs = new Float64Array(samples)
  for (let s = 0; s < samples; s++) {
    const t0 = performance.now()
    for (let b = 0; b < batchSize; b++) {
      sink = (sink + fn()) | 0
    }
    const elapsed = performance.now() - t0
    perOpMs[s] = elapsed / batchSize
  }

  // Prevent dead-code elimination
  if (sink === -0x7fffffff) console.error(sink)

  const sorted = Array.from(perOpMs).sort((a, b) => a - b)
  let sum = 0
  for (let i = 0; i < sorted.length; i++) sum += sorted[i]
  const meanMs = sum / sorted.length
  const p50Ms = percentile(sorted, 0.5)
  const p95Ms = percentile(sorted, 0.95)
  const p99Ms = percentile(sorted, 0.99)
  const minMs = sorted[0] ?? 0
  const maxMs = sorted[sorted.length - 1] ?? 0
  const opsPerSec = meanMs > 0 ? 1000 / meanMs : 0
  const mbPerSec = meanMs > 0 ? (inputBytes / (1024 * 1024)) / (meanMs / 1000) : 0

  return {
    id,
    inputBytes,
    outputBytes,
    warmup,
    iterations: samples * batchSize,
    samples,
    batchSize,
    p50Ms: Number(p50Ms.toFixed(6)),
    p95Ms: Number(p95Ms.toFixed(6)),
    p99Ms: Number(p99Ms.toFixed(6)),
    meanMs: Number(meanMs.toFixed(6)),
    minMs: Number(minMs.toFixed(6)),
    maxMs: Number(maxMs.toFixed(6)),
    opsPerSec: Number(opsPerSec.toFixed(2)),
    mbPerSec: Number(mbPerSec.toFixed(2)),
    check
  }
}

/**
 * Async microbenchmark harness for Ghost packages with async render APIs
 * (such as `@tryghost/kg-lexical-html-renderer`).
 */
export async function measureAsync({ id, inputBytes, outputBytes, warmup, samples, batchSize, check, fn }) {
  let sink = 0
  for (let i = 0; i < warmup; i++) {
    sink = (sink + (await fn())) | 0
  }

  const perOpMs = new Float64Array(samples)
  for (let s = 0; s < samples; s++) {
    const t0 = performance.now()
    for (let b = 0; b < batchSize; b++) {
      sink = (sink + (await fn())) | 0
    }
    const elapsed = performance.now() - t0
    perOpMs[s] = elapsed / batchSize
  }

  if (sink === -0x7fffffff) console.error(sink)

  const sorted = Array.from(perOpMs).sort((a, b) => a - b)
  let sum = 0
  for (let i = 0; i < sorted.length; i++) sum += sorted[i]
  const meanMs = sum / sorted.length
  const p50Ms = percentile(sorted, 0.5)
  const p95Ms = percentile(sorted, 0.95)
  const p99Ms = percentile(sorted, 0.99)
  const minMs = sorted[0] ?? 0
  const maxMs = sorted[sorted.length - 1] ?? 0
  const opsPerSec = meanMs > 0 ? 1000 / meanMs : 0
  const mbPerSec = meanMs > 0 ? (inputBytes / (1024 * 1024)) / (meanMs / 1000) : 0

  return {
    id,
    inputBytes,
    outputBytes,
    warmup,
    iterations: samples * batchSize,
    samples,
    batchSize,
    p50Ms: Number(p50Ms.toFixed(6)),
    p95Ms: Number(p95Ms.toFixed(6)),
    p99Ms: Number(p99Ms.toFixed(6)),
    meanMs: Number(meanMs.toFixed(6)),
    minMs: Number(minMs.toFixed(6)),
    maxMs: Number(maxMs.toFixed(6)),
    opsPerSec: Number(opsPerSec.toFixed(2)),
    mbPerSec: Number(mbPerSec.toFixed(2)),
    check
  }
}

export function wordCount(text) {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).length
}
