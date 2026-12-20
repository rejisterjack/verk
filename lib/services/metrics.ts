import { percentile } from "@/lib/performance-gate";

/**
 * Baseline counters, kept in memory by each server: how long jobs, event dispatches and the
 * routes that time themselves took, and how often they failed. They answer "is this deployment
 * slower than the last one" during an upgrade or a rollback; the measured budgets of the
 * quality gates are collected in the final phase, from a load that is applied on purpose.
 *
 * Nothing here is persisted and nothing leaves the process: a snapshot covers this instance
 * since it started, or since it was last reset.
 */

export type MetricKind = "job" | "handler" | "dispatch" | "request" | "sync";

/** How many of the most recent durations each name keeps, for the percentiles. */
const RING = 240;

type Bucket = {
  count: number;
  failures: number;
  totalMs: number;
  maxMs: number;
  ring: number[];
};

const buckets = new Map<string, Bucket>();

export type Metric = {
  kind: MetricKind;
  name: string;
  samples: number;
  failures: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};

/** Adds one duration. Never throws and never awaits, so it is safe on any path. */
export function recordDuration(
  kind: MetricKind,
  name: string,
  ms: number,
  ok = true,
): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  const key = `${kind}:${name}`;
  let bucket = buckets.get(key);

  if (!bucket) {
    bucket = { count: 0, failures: 0, totalMs: 0, maxMs: 0, ring: [] };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (!ok) bucket.failures += 1;
  bucket.totalMs += ms;
  if (ms > bucket.maxMs) bucket.maxMs = ms;
  bucket.ring.push(ms);
  if (bucket.ring.length > RING) bucket.ring.shift();
}

/** Times `fn` and records the outcome under `name`; returns what `fn` returns. */
export async function timed<T>(
  kind: MetricKind,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  const started = performance.now();

  try {
    const value = await fn();

    recordDuration(kind, name, performance.now() - started);
    return value;
  } catch (error) {
    recordDuration(kind, name, performance.now() - started, false);
    throw error;
  }
}

/** Every counter of this instance, newest names first, with its percentiles. */
export function metricsSnapshot(): Metric[] {
  return [...buckets.entries()].map(([key, bucket]) => {
    const colon = key.indexOf(":");
    const kind = (colon < 0 ? key : key.slice(0, colon)) as MetricKind;
    const name = colon < 0 ? "" : key.slice(colon + 1);

    return {
      kind,
      name,
      samples: bucket.count,
      failures: bucket.failures,
      meanMs: bucket.count ? Math.round(bucket.totalMs / bucket.count) : 0,
      p50Ms: Math.round(percentile(bucket.ring, 0.5)),
      p95Ms: Math.round(percentile(bucket.ring, 0.95)),
      maxMs: Math.round(bucket.maxMs),
    };
  });
}

/** Test hook: forget every counter. */
export function resetMetrics(): void {
  buckets.clear();
}
