import { request as httpsRequest } from "node:https";
import { readFileSync } from "node:fs";

/** Où le nombre de pods d'avant est gardé quand un service est coupé, pour le redémarrer pareil. */
export const REPLICAS_ANNOTATION = "supervision.billetterie/replicas";
const SA = "/var/run/secrets/kubernetes.io/serviceaccount";

/**
 * Appels à l'API Kubernetes avec le compte de service du pod. Le jeton est relu à chaque appel :
 * Kubernetes le renouvelle régulièrement.
 */
export function kubeApi({ host = process.env.KUBERNETES_SERVICE_HOST, port = process.env.KUBERNETES_SERVICE_PORT ?? "443", dir = SA } = {}) {
  const ca = readFileSync(`${dir}/ca.crt`);
  return (method, path, body) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = httpsRequest(
        {
          host,
          port,
          path,
          method,
          ca,
          timeout: 10_000,
          headers: {
            Authorization: `Bearer ${readFileSync(`${dir}/token`, "utf8").trim()}`,
            Accept: "application/json",
            ...(payload ? { "Content-Type": "application/merge-patch+json", "Content-Length": Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => {
            const json = text ? JSON.parse(text) : null;
            if (res.statusCode >= 400) reject(new Error(json?.message ?? `Kubernetes : HTTP ${res.statusCode}`));
            else resolve(json);
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("Kubernetes ne répond pas")));
      req.on("error", reject);
      req.end(payload);
    });
}

/** Où trouver chaque type d'objet dans l'API Kubernetes. */
const KINDS = {
  deployment: "/apis/apps/v1/namespaces/%ns/deployments/",
  statefulset: "/apis/apps/v1/namespaces/%ns/statefulsets/",
  // Fonction Knative : Knative choisit lui-même son nombre de pods, on ne peut que la redémarrer.
  knative: "/apis/serving.knative.dev/v1/namespaces/%ns/services/",
};

/** "web:deployment,catalog-db:statefulset" → { web: "deployment", "catalog-db": "statefulset" } */
export function parseControlApps(text = "") {
  const apps = {};
  for (const item of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [name, kind] = item.split(":");
    if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(name) && Object.hasOwn(KINDS, kind)) apps[name] = kind;
  }
  return apps;
}

/**
 * Couper, démarrer ou redémarrer un service de la liste autorisée, et rien d'autre.
 * @param api fonction (method, path, body) → réponse JSON de Kubernetes
 */
export function controller({ api, namespace, apps }) {
  const path = (app) => KINDS[apps[app]].replace("%ns", namespace) + app;
  const actions = {
    async stop(app) {
      const current = await api("GET", path(app));
      const replicas = current.spec?.replicas ?? 1;
      if (replicas === 0) return { replicas: 0 };
      await api("PATCH", path(app), { metadata: { annotations: { [REPLICAS_ANNOTATION]: String(replicas) } }, spec: { replicas: 0 } });
      return { replicas: 0 };
    },
    async start(app) {
      const current = await api("GET", path(app));
      if ((current.spec?.replicas ?? 0) > 0) return { replicas: current.spec.replicas };
      const saved = Number(current.metadata?.annotations?.[REPLICAS_ANNOTATION]);
      const replicas = Number.isInteger(saved) && saved > 0 && saved <= 10 ? saved : 1;
      await api("PATCH", path(app), { spec: { replicas } });
      return { replicas };
    },
    async restart(app) {
      // Comme « kubectl rollout restart » : les pods sont remplacés un par un. Pour Knative, le modèle
      // modifié crée une nouvelle révision : nouveaux pods, puis bascule du trafic.
      await api("PATCH", path(app), {
        spec: { template: { metadata: { annotations: { "kubectl.kubernetes.io/restartedAt": new Date().toISOString() } } } },
      });
      return {};
    },
  };
  return {
    apps: Object.keys(apps),
    kinds: { ...apps },
    allows: (app) => Object.hasOwn(apps, app),
    async run(app, action) {
      if (!Object.hasOwn(apps, app)) throw Object.assign(new Error("Service non pilotable"), { status: 404 });
      if (!Object.hasOwn(actions, action)) throw Object.assign(new Error("Action inconnue"), { status: 400 });
      if (apps[app] === "knative" && action !== "restart") {
        throw Object.assign(new Error("Une fonction Knative s'éteint et se rallume toute seule : on peut seulement la redémarrer"), { status: 400 });
      }
      return actions[action](app);
    },
  };
}
