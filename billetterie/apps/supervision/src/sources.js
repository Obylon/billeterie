/** Clients HTTP de Prometheus et de Loki. */

async function getJson(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.status !== "success") {
    throw new Error(body?.error ?? `HTTP ${response.status}`);
  }
  return body.data;
}

export function prometheus(baseUrl) {
  return {
    /** Valeur instantanée : { app → nombre } ; la clé "" pour un résultat sans label app. */
    async instant(query) {
      const data = await getJson(`${baseUrl}/api/v1/query?${new URLSearchParams({ query })}`, 10_000);
      const values = {};
      for (const { metric, value } of data.result) values[metric.app ?? ""] = Number(value[1]);
      return values;
    },
    /** Courbes : { app → [[secondes, valeur], …] }. */
    async range(query, start, end, step) {
      const params = new URLSearchParams({ query, start: String(start), end: String(end), step: String(step) });
      const data = await getJson(`${baseUrl}/api/v1/query_range?${params}`, 15_000);
      const series = {};
      for (const { metric, values } of data.result) {
        series[metric.app ?? ""] = values.map(([t, v]) => [Number(t), Number(v)]);
      }
      return series;
    },
  };
}

export function loki(baseUrl) {
  return {
    /** Les dernières lignes, les plus récentes d'abord. */
    async lines(query, sinceSeconds, limit) {
      const end = Date.now() * 1e6;
      const params = new URLSearchParams({
        query,
        start: String(end - sinceSeconds * 1e9),
        end: String(end),
        limit: String(limit),
        direction: "backward",
      });
      const data = await getJson(`${baseUrl}/loki/api/v1/query_range?${params}`, 10_000);
      const lines = [];
      for (const { stream, values } of data.result) {
        for (const [ns, line] of values) {
          lines.push({ time: Number(BigInt(ns) / 1_000_000n), app: stream.app ?? stream.container ?? "", pod: stream.pod ?? "", level: stream.level ?? "", line });
        }
      }
      return lines.sort((a, b) => b.time - a.time).slice(0, limit);
    },
  };
}
