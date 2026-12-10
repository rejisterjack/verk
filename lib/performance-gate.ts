export function percentile(values: number[], fraction: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * fraction) - 1),
  );

  return sorted[index]!;
}

export type PerformanceResult = {
  name: string;
  samples: number;
  failures: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  thresholdMs: number;
  passed: boolean;
};

export async function measureEndpoint(input: {
  name: string;
  url: string;
  headers?: Record<string, string>;
  /** Defaults to GET; PATCH/POST gates (saves, context builds) pass a body. */
  method?: string;
  body?: string;
  samples: number;
  concurrency: number;
  thresholdMs: number;
  fetcher?: typeof fetch;
}): Promise<PerformanceResult> {
  const fetcher = input.fetcher ?? fetch;
  const durations: number[] = [];
  let next = 0;
  let failures = 0;

  async function worker() {
    while (next < input.samples) {
      next += 1;
      const started = performance.now();

      try {
        const response = await fetcher(input.url, {
          headers: input.headers,
          method: input.method,
          body: input.body,
        });

        await response.arrayBuffer();
        if (!response.ok) failures += 1;
      } catch {
        failures += 1;
      } finally {
        durations.push(performance.now() - started);
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(input.samples, Math.max(1, input.concurrency)) },
      () => worker(),
    ),
  );
  const p95Ms = percentile(durations, 0.95);

  return {
    name: input.name,
    samples: durations.length,
    failures,
    p50Ms: percentile(durations, 0.5),
    p95Ms,
    maxMs: Math.max(0, ...durations),
    thresholdMs: input.thresholdMs,
    passed: failures === 0 && p95Ms <= input.thresholdMs,
  };
}
