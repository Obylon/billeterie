import { CHART_APPS, queries } from "./queries.js";

/** Pas des courbes : environ 120 points sur la période, jamais moins de 15 s. */
const stepFor = (seconds) => Math.max(15, Math.round(seconds / 120));

/**
 * Tout ce que la page affiche, calculé en une fois. Une requête en échec n'arrête pas les autres :
 * la valeur manque et l'erreur est rapportée à la page.
 */
export async function snapshot({ prom, namespace, range, rangeSeconds, now = () => Date.now() }) {
  const q = queries(namespace, range);
  const errors = [];
  const safe = async (name, promise, fallback) => {
    try {
      return await promise;
    } catch (error) {
      errors.push(`${name} : ${error.message}`);
      return fallback;
    }
  };
  const instants = async (group) =>
    Object.fromEntries(await Promise.all(Object.entries(group).map(async ([key, query]) => [key, await safe(key, prom.instant(query), {})])));

  const end = Math.floor(now() / 1000);
  const start = end - rangeSeconds;
  const step = stepFor(rangeSeconds);
  const ranges = async (group) =>
    Object.fromEntries(
      await Promise.all(Object.entries(group).map(async ([key, query]) => [key, await safe(key, prom.range(query, start, end, step), {})])),
    );

  const [s, t, b, series] = await Promise.all([instants(q.services), instants(q.total), instants(q.business), ranges(q.series)]);

  const apps = [...new Set([...Object.keys(s.up), ...Object.keys(s.pods), ...Object.keys(s.sla)])].filter(Boolean).sort();
  const num = (v) => (Number.isFinite(v) ? v : null);
  const services = apps.map((app) => {
    const avail = num(s.avail[app]);
    const req = num(s.req[app]);
    const slis = [avail, req].filter((v) => v !== null);
    const sli = slis.length ? Math.min(...slis) : null;
    const sla = num(s.sla[app]);
    return {
      app,
      up: num(s.up[app]),
      pods: num(s.pods[app]) ?? 0,
      podsReady: num(s.podsReady[app]) ?? 0,
      restarts: Math.round(num(s.restarts[app]) ?? 0),
      cpu: num(s.cpu[app]),
      memory: num(s.memory[app]),
      memoryLimit: num(s.memoryLimit[app]),
      rps: num(s.rps[app]),
      errorRate: num(s.rps[app]) ? (num(s.errors[app]) ?? 0) / s.rps[app] : null,
      p95: num(s.p95[app]),
      avail,
      req,
      sli,
      sla,
      budget: sli !== null && sla !== null && sla < 1 ? 1 - (1 - sli) / (1 - sla) : null,
      downtime: avail !== null ? (1 - avail) * rangeSeconds : null,
    };
  });

  const one = (values) => num(values[""]);
  const avail = one(t.avail);
  const req = one(t.req);
  const slis = [avail, req].filter((v) => v !== null);
  const sli = slis.length ? Math.min(...slis) : null;
  const sla = one(t.sla);
  const rps = one(t.rps);
  const total = {
    up: one(t.up),
    avail,
    req,
    sli,
    sla,
    budget: sli !== null && sla !== null && sla < 1 ? 1 - (1 - sli) / (1 - sla) : null,
    downtime: avail !== null ? (1 - avail) * rangeSeconds : null,
    servicesUp: services.filter((x) => x.up === 1).length,
    services: services.filter((x) => x.up !== null).length,
    rps,
    errorRate: rps ? (one(t.errors) ?? 0) / rps : null,
    p95: one(t.p95),
    cpu: one(t.cpu),
    memory: one(t.memory),
  };

  const business = Object.fromEntries(Object.entries(b).map(([key, values]) => [key, Math.round(one(values) ?? 0)]));
  const keep = (bySeries) => Object.fromEntries(CHART_APPS.filter((app) => bySeries[app]).map((app) => [app, bySeries[app]]));

  return {
    at: now(),
    range,
    rangeSeconds,
    step,
    total,
    services,
    business,
    series: {
      rps: keep(series.rps),
      p95: keep(series.p95),
      cpu: keep(series.cpu),
      memory: keep(series.memory),
      up: series.up,
      totalUp: series.totalUp[""] ?? [],
    },
    errors,
  };
}
