# Changelog

## 1.3.2

- Concurrent CLI runs sharing an overdue cache start one background check
  when the interval is positive. They can exit without waiting for the
  registry. A worker that exits normally releases the reservation, and a
  later run can recover an abandoned one after a minute. Recovery removes
  the old worker's pending result so it cannot replace the new one.
- The checker reads preferences again before consuming a cached notice
  and checks the timestamp before starting a worker. Failed lookups
  leave the cache eligible for a retry.

The public API, default one-day interval, explicit zero-interval checks,
ESM and CommonJS exports, TypeScript declarations and Node.js 18 minimum
are unchanged. The package has no runtime dependencies.
