/**
 * Contre un vrai Prometheus et un vrai Loki, si PROMETHEUS_TEST_URL et LOKI_TEST_URL sont donnés
 * (sinon ignoré). Exemple :
 *   docker run -d -p 19090:9090 prom/prometheus:v3.9.1
 *   docker run -d -p 13100:3100 grafana/loki:3.7.1 -config.file=/etc/loki/local-config.yaml
 *   PROMETHEUS_TEST_URL=http://127.0.0.1:19090 LOKI_TEST_URL=http://127.0.0.1:13100 npm test
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { RANGES, logQuery, queries } from "../src/queries.js";
import { loki, prometheus } from "../src/sources.js";
import { buildServer } from "../src/server.js";

const PROM = process.env.PROMETHEUS_TEST_URL;
const LOKI = process.env.LOKI_TEST_URL;
const skip = !PROM || !LOKI ? "PROMETHEUS_TEST_URL et LOKI_TEST_URL non définis" : false;

describe("sources réelles", { skip }, () => {
  test("chaque requête Prometheus est acceptée, pour chaque période", async () => {
    const prom = prometheus(PROM);
    const now = Math.floor(Date.now() / 1000);
    for (const range of Object.keys(RANGES)) {
      const q = queries("billetterie", range);
      for (const [group, entries] of Object.entries(q)) {
        for (const [key, query] of Object.entries(entries)) {
          await assert.doesNotReject(prom.instant(query), `${range} ${group}.${key}`);
          if (group === "series") await assert.doesNotReject(prom.range(query, now - 3600, now, 30), `${range} range ${key}`);
        }
      }
    }
  });

  test("les textes piégés restent des requêtes LogQL valides", async () => {
    const logs = loki(LOKI);
    const traps = ['"} |= "x', '" or {namespace=~".+"} |= "', "\\", '\\"', "(?i)[a-z]+$", "a.b*c", "é ü ç", "{{.}}", "`x`"];
    for (const text of traps) {
      await assert.doesNotReject(logs.lines(logQuery("billetterie", { app: "web", level: "error", text }), 3600, 10), text);
    }
  });

  describe("serveur branché sur Prometheus et Loki", () => {
    let server, base;
    const now = Date.now();
    before(async () => {
      // Quelques lignes, poussées comme Alloy le ferait.
      const line = (offset, app, level, text) => ({ stream: { namespace: "billetterie", app, level }, values: [[String((now - offset) * 1e6), text]] });
      const push = await fetch(`${LOKI}/loki/api/v1/push`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ streams: [
          line(3000, "booking-service", "info", "Réservation ABCD2345 bloquée"),
          line(2000, "booking-service", "error", 'Connexion refusée "booking-db"'),
          line(1000, "payment-service", "error", "Erreur Stripe"),
          line(500, "payment-service", "warn", "Double paiement remboursé"),
        ] }),
      });
      assert.equal(push.status, 204);
      server = buildServer({ prom: prometheus(PROM), logs: loki(LOKI), namespace: "billetterie", user: "admin", password: "" });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

    test("/api/snapshot sans erreur de requête", async () => {
      for (const range of Object.keys(RANGES)) {
        const response = await fetch(`${base}/api/snapshot?range=${range}`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(body.errors, [], `${range} : ${body.errors.join(" ; ")}`);
      }
    });

    test("/api/logs filtre et trie, les plus récentes d'abord", async () => {
      // Loki peut mettre un instant à rendre les lignes visibles.
      let lines = [];
      for (let i = 0; i < 30 && lines.length < 4; i++) {
        lines = (await (await fetch(`${base}/api/logs?since=600`)).json()).lines;
        if (lines.length < 4) await new Promise((r) => setTimeout(r, 1000));
      }
      assert.deepEqual(lines.map((l) => l.line), ["Double paiement remboursé", "Erreur Stripe", 'Connexion refusée "booking-db"', "Réservation ABCD2345 bloquée"]);
      assert.ok(lines.every((l, i) => i === 0 || lines[i - 1].time >= l.time));

      const errors = (await (await fetch(`${base}/api/logs?level=error&since=600`)).json()).lines;
      assert.deepEqual(errors.map((l) => l.app), ["payment-service", "booking-service"]);

      const booking = (await (await fetch(`${base}/api/logs?app=booking-service&since=600`)).json()).lines;
      assert.equal(booking.length, 2);
      assert.ok(booking.every((l) => l.app === "booking-service"));

      const quoted = (await (await fetch(`${base}/api/logs?q=${encodeURIComponent('"BOOKING-DB"')}&since=600`)).json()).lines;
      assert.deepEqual(quoted.map((l) => l.line), ['Connexion refusée "booking-db"']);

      const regexLike = (await (await fetch(`${base}/api/logs?q=${encodeURIComponent("Stripe.*")}&since=600`)).json()).lines;
      assert.deepEqual(regexLike, [], "le texte cherché n'est pas interprété comme une regex");
    });
  });
});
