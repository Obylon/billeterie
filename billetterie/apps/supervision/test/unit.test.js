import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { snapshot } from "../src/snapshot.js";
import { buildServer } from "../src/server.js";
import { logQuery, queries, RANGES } from "../src/queries.js";
import { controller, parseControlApps, REPLICAS_ANNOTATION } from "../src/kube.js";

/** Faux Prometheus : répond selon la requête, via une table de correspondances. */
function fakeProm(table, { fail = [] } = {}) {
  const q = queries("billetterie", "1h");
  // Les courbes (range) cherchent d'abord dans series : rps et p95 y ont la même requête que dans services.
  const lookup = (query, groups = Object.keys(q)) => {
    for (const group of groups) {
      const entries = q[group];
      for (const [key, expr] of Object.entries(entries)) {
        if (expr === query) return `${group}.${key}`;
      }
    }
    return null;
  };
  return {
    calls: [],
    async instant(query) {
      const key = lookup(query);
      this.calls.push(key);
      if (fail.includes(key)) throw new Error("boom");
      return table[key] ?? {};
    },
    async range(query) {
      const key = lookup(query, ["series", ...Object.keys(q)]);
      if (fail.includes(key)) throw new Error("boom");
      return table[`range.${key}`] ?? {};
    },
  };
}

const TABLE = {
  "services.up": { web: 1, "api-gateway": 1, "booking-db": 1, mailpit: 0 },
  "services.pods": { web: 2, "api-gateway": 1, "booking-db": 1, mailpit: 1 },
  "services.podsReady": { web: 2, "api-gateway": 1, "booking-db": 1 },
  "services.restarts": { web: 0.4, "api-gateway": 2.6 },
  "services.cpu": { web: 0.05 },
  "services.memory": { web: 100e6 },
  "services.memoryLimit": { web: 384e6 },
  "services.rps": { "api-gateway": 10 },
  "services.errors": { "api-gateway": 0.5 },
  "services.p95": { "api-gateway": 0.2 },
  "services.avail": { web: 1, "api-gateway": 0.9995, "booking-db": 0.99, mailpit: 0.5 },
  "services.req": { "api-gateway": 0.998 },
  "services.slo": { web: 0.999, "api-gateway": 0.999, "booking-db": 0.999, mailpit: 0.999 },
  "services.sla": { web: 0.995, "api-gateway": 0.995, "booking-db": 0.995, mailpit: 0.995 },
  "total.avail": { "": 0.99 },
  "total.req": { "": 0.998 },
  "total.slo": { "": 0.999 },
  "total.sla": { "": 0.995 },
  "total.up": { "": 1 },
  "total.rps": { "": 10 },
  "total.errors": { "": 1 },
  "total.p95": { "": 0.3 },
  "total.cpu": { "": 0.5 },
  "total.memory": { "": 1e9 },
  "business.held": { "": 7.4 },
  "business.paidCents": { "": 7700 },
  "range.series.rps": { "api-gateway": [[1, 2]], mailpit: [[1, 1]], "": [[1, 3]] },
  "range.series.totalUp": { "": [[1, 1], [2, 0]] },
};

describe("snapshot", () => {
  test("SLI, budget, temps de panne par service et au total", async () => {
    const snap = await snapshot({ prom: fakeProm(TABLE), namespace: "billetterie", range: "1h", rangeSeconds: 3600, now: () => 1_000_000 });
    const by = Object.fromEntries(snap.services.map((s) => [s.app, s]));
    assert.deepEqual(Object.keys(by), ["api-gateway", "booking-db", "mailpit", "web"]);

    // SLI retenu : le plus bas des deux.
    assert.equal(by["api-gateway"].sli, 0.998);
    assert.ok(Math.abs(by["api-gateway"].budget - (1 - 0.002 / 0.001)) < 1e-9);
    assert.equal(by["api-gateway"].errorRate, 0.05);
    assert.ok(Math.abs(by["api-gateway"].downtime - 0.0005 * 3600) < 1e-9);
    assert.equal(by["api-gateway"].restarts, 3);

    // Sans métriques HTTP : SLI requêtes absent, SLI = disponibilité.
    assert.equal(by["booking-db"].req, null);
    assert.equal(by["booking-db"].sli, 0.99);
    assert.equal(by["booking-db"].rps, null);
    assert.equal(by["booking-db"].errorRate, null);
    assert.equal(by.web.sli, 1);
    assert.equal(by.web.budget, 1);
    assert.equal(by.mailpit.podsReady, 0);

    // SLO (objectif interne) et SLA (engagement client) ; le budget d'erreur se calcule sur le SLO.
    assert.equal(by.web.slo, 0.999);
    assert.equal(by.web.sla, 0.995);
    assert.equal(snap.total.slo, 0.999);
    assert.equal(snap.total.sla, 0.995);
    assert.ok(Math.abs(snap.total.budget - (1 - 0.01 / 0.001)) < 1e-9);
    assert.equal(snap.total.sli, 0.99);
    assert.equal(snap.total.servicesUp, 3);
    assert.equal(snap.total.services, 4);
    assert.equal(snap.total.errorRate, 0.1);
    assert.ok(Math.abs(snap.total.downtime - 36) < 1e-9);
    assert.equal(snap.business.held, 7);
    assert.equal(snap.business.paidCents, 7700);
    assert.equal(snap.business.emailsSent, 0);

    // Graphiques : seulement les applications suivies, dans l'ordre fixe.
    assert.deepEqual(Object.keys(snap.series.rps), ["api-gateway"]);
    assert.deepEqual(snap.series.totalUp, [[1, 1], [2, 0]]);
    assert.deepEqual(snap.errors, []);
    assert.equal(snap.at, 1_000_000);
    assert.equal(snap.step, 30);
  });

  test("une requête en échec n'empêche pas les autres", async () => {
    const snap = await snapshot({
      prom: fakeProm(TABLE, { fail: ["services.cpu", "total.req", "series.p95"] }),
      namespace: "billetterie", range: "1h", rangeSeconds: 3600,
    });
    assert.equal(snap.errors.length, 3);
    assert.ok(snap.errors.every((e) => e.endsWith("boom")));
    assert.equal(snap.services.find((s) => s.app === "web").cpu, null);
    assert.equal(snap.total.req, null);
    assert.equal(snap.total.sli, 0.99);
    assert.deepEqual(snap.series.p95, {});
  });

  test("machines : mémoire, disque et mémoire réservée par les pods", async () => {
    const G = 1024 ** 3;
    const snap = await snapshot({
      prom: fakeProm({
        "nodes.memTotal": { master1: 4 * G, worker1: 4 * G },
        "nodes.memAvailable": { master1: 3 * G, worker1: 0.4 * G },
        "nodes.cpu": { worker1: 0.35 },
        "nodes.cores": { worker1: 2 },
        "nodes.diskSize": { worker1: 40 * G },
        "nodes.diskAvailable": { worker1: 10 * G },
        "nodes.allocatable": { master1: 3.8 * G, worker1: 3.8 * G, worker2: 3.8 * G },
        "nodes.requested": { worker1: 1.9 * G },
        "nodes.pods": { worker1: 21 },
        "nodes.podsMax": { worker1: 110 },
        "nodes.control": { master1: 1 },
      }),
      namespace: "billetterie", range: "1h", rangeSeconds: 3600,
    });
    const by = Object.fromEntries(snap.nodes.map((n) => [n.name, n]));
    assert.deepEqual(Object.keys(by), ["master1", "worker1", "worker2"]);
    assert.equal(by.master1.control, true);
    assert.equal(by.worker1.control, false);
    assert.ok(Math.abs(by.worker1.memRatio - 0.9) < 1e-9);
    assert.ok(Math.abs(by.worker1.memUsed - 3.6 * G) < 1);
    assert.equal(by.worker1.diskRatio, 0.75);
    assert.equal(by.worker1.requestedRatio, 0.5);
    assert.equal(by.worker1.pods, 21);
    // Rien de réservé sur master1 : 0, pas « inconnu ». Pas de node-exporter sur worker2 : valeurs nulles.
    assert.equal(by.master1.requestedRatio, 0);
    assert.equal(by.worker2.memRatio, null);
    assert.equal(by.worker2.diskRatio, null);
  });

  test("aucune donnée : pas de plantage, valeurs nulles", async () => {
    const snap = await snapshot({ prom: fakeProm({}), namespace: "billetterie", range: "7d", rangeSeconds: RANGES["7d"] });
    assert.deepEqual(snap.services, []);
    assert.deepEqual(snap.nodes, []);
    assert.equal(snap.total.sli, null);
    assert.equal(snap.total.budget, null);
    assert.deepEqual(snap.series.totalUp, []);
    assert.equal(snap.step, Math.round(RANGES["7d"] / 120));
  });
});

describe("logQuery", () => {
  test("sélection et texte échappé", () => {
    assert.equal(logQuery("billetterie", {}), '{namespace="billetterie"}');
    assert.equal(logQuery("billetterie", { app: "web", level: "error" }), '{namespace="billetterie", app="web", level="error"}');
    assert.equal(logQuery("billetterie", { text: "a.b" }), '{namespace="billetterie"} |~ "(?i)a\\\\.b"');
    assert.equal(logQuery("billetterie", { text: 'dit "oui"' }), '{namespace="billetterie"} |~ "(?i)dit \\"oui\\""');
    assert.equal(logQuery("billetterie", { text: "c:\\x" }), '{namespace="billetterie"} |~ "(?i)c:\\\\\\\\x"');
  });

  test("pas d'injection : la chaîne LogQL ne se referme jamais", () => {
    for (const text of ['"} |= "x', '" or {namespace=~".+"} |= "', "\\", '\\"', "(?i)[a-z]+$"]) {
      const query = logQuery("billetterie", { text });
      const literal = query.slice(query.indexOf('|~ "') + 4);
      // Le littéral se termine par le seul guillemet non échappé de la fin.
      let i = 0, closedAt = -1;
      while (i < literal.length) {
        if (literal[i] === "\\") { i += 2; continue; }
        if (literal[i] === '"') { closedAt = i; break; }
        i++;
      }
      assert.equal(closedAt, literal.length - 1, `injection possible : ${query}`);
    }
  });
});

/** Faux Kubernetes : garde les objets en mémoire et applique les merge-patch. */
function fakeKube(objects) {
  const calls = [];
  const merge = (target, patch) => {
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === "object") target[k] = merge(target[k] ?? {}, v);
      else target[k] = v;
    }
    return target;
  };
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const object = objects[path];
    if (!object) throw new Error("not found");
    if (method === "PATCH") merge(object, body);
    return structuredClone(object);
  };
  return { api, calls };
}

describe("pilotage des services", () => {
  test("liste autorisée lue depuis CONTROL_APPS, entrées invalides ignorées", () => {
    assert.deepEqual(parseControlApps("web:deployment, booking-db:statefulset,bad:pod,Evil:deployment,,x"), {
      web: "deployment",
      "booking-db": "statefulset",
    });
  });

  test("couper garde le nombre de pods, démarrer le remet", async () => {
    const dep = "/apis/apps/v1/namespaces/billetterie/deployments/web";
    const sts = "/apis/apps/v1/namespaces/billetterie/statefulsets/booking-db";
    const kube = fakeKube({ [dep]: { metadata: {}, spec: { replicas: 2 } }, [sts]: { metadata: {}, spec: { replicas: 1 } } });
    const c = controller({ api: kube.api, namespace: "billetterie", apps: { web: "deployment", "booking-db": "statefulset" } });

    assert.deepEqual(await c.run("web", "stop"), { replicas: 0 });
    const stopped = await kube.api("GET", dep);
    assert.equal(stopped.spec.replicas, 0);
    assert.equal(stopped.metadata.annotations[REPLICAS_ANNOTATION], "2");
    // Couper deux fois ne perd pas le nombre d'avant.
    await c.run("web", "stop");
    assert.equal((await kube.api("GET", dep)).metadata.annotations[REPLICAS_ANNOTATION], "2");
    assert.deepEqual(await c.run("web", "start"), { replicas: 2 });
    assert.deepEqual(await c.run("web", "start"), { replicas: 2 });

    await c.run("booking-db", "restart");
    assert.match((await kube.api("GET", sts)).spec.template.metadata.annotations["kubectl.kubernetes.io/restartedAt"], /^\d{4}-/);
  });

  test("démarrer sans nombre gardé : 1 pod ; valeur absurde ignorée", async () => {
    const dep = "/apis/apps/v1/namespaces/billetterie/deployments/web";
    const kube = fakeKube({ [dep]: { metadata: { annotations: { [REPLICAS_ANNOTATION]: "5000" } }, spec: { replicas: 0 } } });
    const c = controller({ api: kube.api, namespace: "billetterie", apps: { web: "deployment" } });
    assert.deepEqual(await c.run("web", "start"), { replicas: 1 });
  });

  test("fonction Knative : redémarrer crée une révision, couper et démarrer refusés", async () => {
    const ksvc = "/apis/serving.knative.dev/v1/namespaces/billetterie/services/ticket";
    const kube = fakeKube({ [ksvc]: { metadata: {}, spec: { template: { metadata: {} } } } });
    const c = controller({ api: kube.api, namespace: "billetterie", apps: parseControlApps("ticket:knative") });
    assert.deepEqual(c.kinds, { ticket: "knative" });
    await assert.rejects(() => c.run("ticket", "stop"), { status: 400 });
    await assert.rejects(() => c.run("ticket", "start"), { status: 400 });
    assert.equal(kube.calls.length, 0);
    await c.run("ticket", "restart");
    assert.match((await kube.api("GET", ksvc)).spec.template.metadata.annotations["kubectl.kubernetes.io/restartedAt"], /^\d{4}-/);
  });

  test("rien en dehors de la liste", async () => {
    const kube = fakeKube({});
    const c = controller({ api: kube.api, namespace: "billetterie", apps: { web: "deployment" } });
    await assert.rejects(() => c.run("supervision", "stop"), { status: 404 });
    await assert.rejects(() => c.run("constructor", "stop"), { status: 404 });
    await assert.rejects(() => c.run("web", "delete"), { status: 400 });
    assert.equal(kube.calls.length, 0);
  });
});

describe("serveur", () => {
  let server, base;
  const logsCalls = [];
  const controlCalls = [];
  before(async () => {
    server = buildServer({
      control: {
        apps: ["web"],
        kinds: { web: "deployment" },
        async run(app, action) {
          controlCalls.push([app, action]);
          if (app !== "web") throw Object.assign(new Error("Service non pilotable"), { status: 404 });
          return { replicas: action === "stop" ? 0 : 1 };
        },
      },
      log: () => {},
      prom: fakeProm(TABLE),
      logs: { async lines(query, since, limit) { logsCalls.push({ query, since, limit }); return [{ time: 1, app: "web", level: "info", line: "ok" }]; } },
      namespace: "billetterie", user: "admin", password: "s3cret", refreshMs: 200,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const auth = { Authorization: `Basic ${Buffer.from("admin:s3cret").toString("base64")}` };

  test("mot de passe exigé, sauf pour /healthz", async () => {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const none = await fetch(`${base}/api/snapshot`);
    assert.equal(none.status, 401);
    assert.match(none.headers.get("www-authenticate"), /^Basic /);
    const wrong = await fetch(`${base}/`, { headers: { Authorization: `Basic ${Buffer.from("admin:faux").toString("base64")}` } });
    assert.equal(wrong.status, 401);
    const other = await fetch(`${base}/`, { headers: { Authorization: "Bearer x" } });
    assert.equal(other.status, 401);
  });

  test("couper un service : mot de passe, en-tête maison et même origine exigés", async () => {
    const post = (path, headers = {}) => fetch(`${base}${path}`, { method: "POST", headers: { ...auth, "X-Supervision": "1", ...headers } });
    assert.equal((await fetch(`${base}/api/services/web/stop`, { method: "POST", headers: { "X-Supervision": "1" } })).status, 401);
    assert.equal((await fetch(`${base}/api/services/web/stop`, { method: "POST", headers: auth })).status, 403);
    assert.equal((await post("/api/services/web/stop", { Origin: "http://evil.example" })).status, 403);
    assert.equal((await post("/api/services/web/stop", { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal(controlCalls.length, 0);

    const ok = await post("/api/services/web/stop", { Origin: base });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { app: "web", action: "stop", replicas: 0 });
    assert.equal((await post("/api/services/mailpit/stop")).status, 404);
    assert.equal((await post("/api/services/web/delete")).status, 405);
    assert.equal((await fetch(`${base}/api/services/web/stop`, { headers: auth })).status, 404);
    assert.deepEqual(controlCalls, [["web", "stop"], ["mailpit", "stop"]]);

    const snap = await (await fetch(`${base}/api/snapshot`, { headers: auth })).json();
    assert.deepEqual(snap.controllable, { web: "deployment" });
  });

  test("/api/snapshot, période inconnue ramenée à 1h, en-têtes de sécurité", async () => {
    const response = await fetch(`${base}/api/snapshot?range=99y`, { headers: auth });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.range, "1h");
    assert.equal(body.rangeSeconds, 3600);
    assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const week = await (await fetch(`${base}/api/snapshot?range=7d`, { headers: auth })).json();
    assert.equal(week.range, "7d");
  });

  test("/api/stream envoie un état en direct", async () => {
    const controller = new AbortController();
    const response = await fetch(`${base}/api/stream?range=24h`, { headers: auth, signal: controller.signal });
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    const reader = response.body.getReader();
    let text = "";
    while (!text.includes("event: snapshot\ndata: ")) text += new TextDecoder().decode((await reader.read()).value);
    controller.abort();
    const data = JSON.parse(text.split("event: snapshot\ndata: ")[1].split("\n")[0]);
    assert.equal(data.range, "24h");
  });

  test("/api/logs : filtres vérifiés", async () => {
    assert.equal((await fetch(`${base}/api/logs?app=${encodeURIComponent('web"}')}`, { headers: auth })).status, 400);
    assert.equal((await fetch(`${base}/api/logs?app=Web`, { headers: auth })).status, 400);
    assert.equal((await fetch(`${base}/api/logs?level=fatal`, { headers: auth })).status, 400);
    const ok = await fetch(`${base}/api/logs?app=booking-service&level=error&q=${encodeURIComponent('a"b')}&since=999999`, { headers: auth });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).lines.length, 1);
    const call = logsCalls.at(-1);
    assert.equal(call.query, '{namespace="billetterie", app="booking-service", level="error"} |~ "(?i)a\\"b"');
    assert.equal(call.since, 86400);
    await fetch(`${base}/api/logs`, { headers: auth });
    assert.equal(logsCalls.at(-1).since, 3600);
  });

  test("fichiers : seulement ceux de public/", async () => {
    const index = await fetch(`${base}/`, { headers: auth });
    // public/ est écrit par un autre agent : 200 s'il existe déjà, 404 sinon, jamais d'erreur.
    assert.ok([200, 404].includes(index.status));
    if (index.status === 200) assert.match(index.headers.get("content-type"), /text\/html/);
    for (const path of ["/../src/server.js", "/..%2fsrc%2fserver.js", "/%2e%2e/package.json", "/package.json", "/src/server.js", "/x.json"]) {
      const response = await fetch(`${base}${path}`, { headers: auth });
      assert.equal(response.status, 404, path);
    }
  });

  test("seul GET est accepté", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      assert.equal((await fetch(`${base}/api/snapshot`, { method, headers: auth })).status, 405);
    }
  });
});

test("sans mot de passe configuré, accès libre", async () => {
  const open = buildServer({ prom: fakeProm({}), logs: { lines: async () => [] }, namespace: "billetterie", user: "admin", password: "" });
  await new Promise((resolve) => open.listen(0, "127.0.0.1", resolve));
  try {
    assert.equal((await fetch(`http://127.0.0.1:${open.address().port}/api/snapshot`)).status, 200);
  } finally {
    await new Promise((resolve) => open.close(resolve));
  }
});
