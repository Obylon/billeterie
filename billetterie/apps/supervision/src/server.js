import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { extname, join } from "node:path";
import { RANGES, logQuery } from "./queries.js";
import { loki, prometheus } from "./sources.js";
import { snapshot } from "./snapshot.js";

const env = process.env;
const config = {
  port: Number(env.PORT ?? 8090),
  namespace: env.APP_NAMESPACE ?? "billetterie",
  prometheusUrl: (env.PROMETHEUS_URL ?? "http://localhost:9090").replace(/\/$/, ""),
  lokiUrl: (env.LOKI_URL ?? "http://localhost:3100").replace(/\/$/, ""),
  user: env.DASHBOARD_USER ?? "admin",
  password: env.DASHBOARD_PASSWORD ?? "",
  refreshMs: Number(env.REFRESH_MS ?? 5000),
};

const PUBLIC = join(import.meta.dirname, "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const LEVELS = new Set(["error", "warn", "info", "debug"]);
const APP_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * @param deps.prom / deps.logs sources de données (remplaçables dans les tests)
 */
export function buildServer({ prom, logs, namespace, user, password, refreshMs = 5000 }) {
  // Un calcul par période, partagé par tous les onglets ouverts pendant quelques secondes.
  const cache = new Map();
  function current(range) {
    const hit = cache.get(range);
    if (hit && Date.now() - hit.at < refreshMs - 500) return hit.promise;
    const promise = snapshot({ prom, namespace, range, rangeSeconds: RANGES[range] });
    cache.set(range, { at: Date.now(), promise });
    promise.catch(() => cache.delete(range));
    return promise;
  }

  const expected = Buffer.from(`Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`);
  const authorized = (request) => {
    if (!password) return true;
    const given = Buffer.from(request.headers.authorization ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const send = (response, status, body, type = "application/json; charset=utf-8") => {
    response.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    });
    response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/healthz") return send(response, 200, { status: "UP" });
    if (!authorized(request)) {
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="Supervision billetterie", charset="UTF-8"' });
      return response.end();
    }
    if (request.method !== "GET") return send(response, 405, { error: "Méthode non permise" });

    try {
      // Flux en direct (Server-Sent Events) : un état complet toutes les refreshMs, sans rien cliquer.
      if (url.pathname === "/api/stream") {
        const range = RANGES[url.searchParams.get("range")] ? url.searchParams.get("range") : "1h";
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
        let closed = false;
        const push = async () => {
          try {
            const data = await current(range);
            if (!closed) response.write(`event: snapshot\ndata: ${JSON.stringify(data)}\n\n`);
          } catch (error) {
            if (!closed) response.write(`event: failure\ndata: ${JSON.stringify({ error: error.message })}\n\n`);
          }
        };
        const timer = setInterval(push, refreshMs);
        request.on("close", () => {
          closed = true;
          clearInterval(timer);
        });
        response.write(`retry: 3000\n\n`);
        return push();
      }

      if (url.pathname === "/api/snapshot") {
        const range = RANGES[url.searchParams.get("range")] ? url.searchParams.get("range") : "1h";
        return send(response, 200, await current(range));
      }

      if (url.pathname === "/api/logs") {
        const app = url.searchParams.get("app") ?? "";
        const level = url.searchParams.get("level") ?? "";
        const text = (url.searchParams.get("q") ?? "").slice(0, 200);
        if ((app && !APP_NAME.test(app)) || (level && !LEVELS.has(level))) return send(response, 400, { error: "Filtre invalide" });
        const sinceSeconds = Math.min(Number(url.searchParams.get("since")) || 3600, 86400);
        const lines = await logs.lines(logQuery(namespace, { app, level, text }), sinceSeconds, 300);
        return send(response, 200, { lines });
      }

      // Fichiers de la page.
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[a-z0-9-]+\.(html|js|css|svg)$/.test(file)) return send(response, 404, { error: "Introuvable" });
      const body = await readFile(join(PUBLIC, file)).catch(() => null);
      if (!body) return send(response, 404, { error: "Introuvable" });
      return send(response, 200, body, TYPES[extname(file)]);
    } catch (error) {
      return send(response, 502, { error: `Source de données injoignable : ${error.message}` });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!config.password) console.warn("DASHBOARD_PASSWORD absent : le tableau de bord est ouvert sans mot de passe");
  const server = buildServer({
    prom: prometheus(config.prometheusUrl),
    logs: loki(config.lokiUrl),
    namespace: config.namespace,
    user: config.user,
    password: config.password,
    refreshMs: config.refreshMs,
  });
  server.listen(config.port, () => console.log(`Supervision sur le port ${config.port}`));
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close(() => process.exit(0)));
}
