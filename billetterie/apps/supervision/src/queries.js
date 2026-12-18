/**
 * Les requêtes Prometheus du tableau de bord. Fixées ici, côté serveur : le navigateur ne choisit que
 * la période, dans une liste fermée, jamais une requête.
 */

export const RANGES = { "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800, "30d": 2592000 };

/** Les applications tracées dans les graphiques, dans un ordre fixe : chacune garde sa couleur. */
export const CHART_APPS = ["web", "api-gateway", "catalog-service", "booking-service", "payment-service", "notification-service"];

export function queries(ns, range) {
  const HTTP = `namespace="${ns}", uri!~"/actuator.*|/health.*|/metrics"`;
  const CTR = `namespace="${ns}", container!="", container!="POD"`;
  // Rattache une série de pod à son application (label app du pod, exposé par kube-state-metrics).
  const byPod = (expr) =>
    `label_replace((${expr}) * on (namespace, pod) group_left (label_app) kube_pod_labels{namespace="${ns}", label_app!=""}, "app", "$1", "label_app", "(.+)")`;
  const byApplication = (expr) => `label_replace(${expr}, "app", "$1", "application", "(.+)")`;
  const reqSli = (sel, by = "by (app) ") => {
    const errors = `sum ${by}(${byApplication(`increase(http_server_requests_seconds_count{${sel}, outcome="SERVER_ERROR"}[${range}])`)})`;
    const total = `sum ${by}(${byApplication(`increase(http_server_requests_seconds_count{${sel}}[${range}])`)})`;
    return `(1 - (${errors} or ${total} * 0) / clamp_min(${total}, 1e-9))`;
  };
  const rps = (sel) => `sum by (app) (${byApplication(`rate(http_server_requests_seconds_count{${sel}}[2m])`)})`;
  const p95 = (sel) =>
    `histogram_quantile(0.95, sum by (app, le) (${byApplication(`rate(http_server_requests_seconds_bucket{${sel}}[2m])`)}))`;
  const GATEWAY = `${HTTP}, application="api-gateway"`;
  const availApp = `avg_over_time(billetterie:app_up[${range}])`;
  const reqApp = reqSli(HTTP);
  const availTotal = `avg_over_time(billetterie:application_up[${range}])`;
  const reqTotal = reqSli(GATEWAY, "");
  const sum = (expr) => `sum(${expr}) or vector(0)`;
  const increase = (metric, sel) => sum(`increase(${metric}{${sel}}[${range}])`);

  // Machines du cluster : node-exporter (mesures du système) rattaché au nom de la machine,
  // kube-state-metrics (pods placés et mémoire réservée) rattaché au nœud Kubernetes du même nom.
  const byHost = (expr) =>
    `sum by (app) (label_replace((${expr}) * on (instance) group_left (nodename) node_uname_info, "app", "$1", "nodename", "(.+)"))`;
  const byNode = (expr) => `sum by (app) (label_replace(${expr}, "app", "$1", "node", "(.+)"))`;
  const ROOT = `mountpoint="/", fstype!~"tmpfs|overlay|squashfs"`;
  const running = `on (namespace, pod) group_left () (max by (namespace, pod) (kube_pod_status_phase{phase=~"Pending|Running"}) == 1)`;

  return {
    // Par machine : valeurs du moment.
    nodes: {
      memTotal: byHost("node_memory_MemTotal_bytes"),
      memAvailable: byHost("node_memory_MemAvailable_bytes"),
      cpu: byHost('1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[2m]))'),
      cores: byHost('count by (instance) (node_cpu_seconds_total{mode="idle"})'),
      diskSize: byHost(`max by (instance) (node_filesystem_size_bytes{${ROOT}})`),
      diskAvailable: byHost(`max by (instance) (node_filesystem_avail_bytes{${ROOT}})`),
      allocatable: byNode('kube_node_status_allocatable{resource="memory"}'),
      requested: byNode(`kube_pod_container_resource_requests{resource="memory"} * ${running}`),
      pods: byNode(`kube_pod_info * ${running}`),
      podsMax: byNode('kube_node_status_allocatable{resource="pods"}'),
      control: byNode('max by (node) (kube_node_role{role=~"control-plane|master"})'),
    },
    // Par application : valeurs du moment et SLI sur la période.
    services: {
      up: "billetterie:app_up",
      podsReady: `sum by (app) (${byPod(`kube_pod_status_ready{namespace="${ns}", condition="true"}`)})`,
      pods: `count by (app) (${byPod(`kube_pod_info{namespace="${ns}"}`)})`,
      restarts: `sum by (app) (${byPod(`increase(kube_pod_container_status_restarts_total{namespace="${ns}"}[24h])`)})`,
      cpu: `sum by (app) (${byPod(`rate(container_cpu_usage_seconds_total{${CTR}}[2m])`)})`,
      memory: `sum by (app) (${byPod(`container_memory_working_set_bytes{${CTR}}`)})`,
      memoryLimit: `sum by (app) (${byPod(`kube_pod_container_resource_limits{namespace="${ns}", resource="memory"}`)})`,
      rps: rps(HTTP),
      errors: `sum by (app) (${byApplication(`rate(http_server_requests_seconds_count{${HTTP}, outcome="SERVER_ERROR"}[2m])`)})`,
      p95: p95(HTTP),
      avail: availApp,
      req: reqApp,
      slo: 'max by (app) (billetterie:slo_objective{app!="application"})',
      sla: 'max by (app) (billetterie:sla_objective{app!="application"})',
      // Pods demandés : 0 quand le service a été coupé.
      desired: `label_replace(kube_deployment_spec_replicas{namespace="${ns}"}, "app", "$1", "deployment", "(.+)") or label_replace(kube_statefulset_replicas{namespace="${ns}"}, "app", "$1", "statefulset", "(.+)")`,
    },
    // Au total : parcours d'achat complet et requêtes reçues par la gateway.
    total: {
      avail: availTotal,
      req: reqTotal,
      slo: 'max(billetterie:slo_objective{app="application"})',
      sla: 'max(billetterie:sla_objective{app="application"})',
      up: "billetterie:application_up",
      rps: `sum(rate(http_server_requests_seconds_count{${GATEWAY}}[2m])) or vector(0)`,
      errors: `sum(rate(http_server_requests_seconds_count{${GATEWAY}, outcome="SERVER_ERROR"}[2m])) or vector(0)`,
      p95: `histogram_quantile(0.95, sum by (le) (rate(http_server_requests_seconds_bucket{${GATEWAY}}[2m])))`,
      cpu: `sum(rate(container_cpu_usage_seconds_total{${CTR}}[2m]))`,
      memory: `sum(container_memory_working_set_bytes{${CTR}})`,
    },
    // Activité de la billetterie sur la période.
    business: {
      held: increase("billetterie_seats_total", 'event="held"'),
      confirmed: increase("billetterie_seats_total", 'event="confirmed"'),
      cancelled: increase("billetterie_seats_total", 'event="cancelled"'),
      expired: increase("billetterie_bookings_total", 'event="expired"'),
      paidCents: increase("billetterie_payments_amount_cents_total", 'event="paid"'),
      refundedCents: increase("billetterie_payments_amount_cents_total", 'event=~".*refunded"'),
      emailsSent: increase("billetterie_emails_total", 'outcome="sent"'),
      emailsFailed: increase("billetterie_emails_total", 'outcome="failed"'),
    },
    // Courbes sur la période, par application.
    series: {
      rps: rps(HTTP),
      p95: p95(HTTP),
      cpu: `sum by (app) (${byPod(`rate(container_cpu_usage_seconds_total{${CTR}}[2m])`)})`,
      memory: `sum by (app) (${byPod(`container_memory_working_set_bytes{${CTR}}`)})`,
      up: "billetterie:app_up",
      totalUp: "billetterie:application_up",
    },
  };
}

/** Ligne de logs : sélection Loki depuis des valeurs déjà vérifiées, et texte cherché tel quel (sans regex). */
export function logQuery(ns, { app, level, text }) {
  const labels = [`namespace="${ns}"`];
  if (app) labels.push(`app="${app}"`);
  if (level) labels.push(`level="${level}"`);
  let query = `{${labels.join(", ")}}`;
  if (text) {
    // Insensible à la casse ; le texte est échappé pour la regex, puis pour la chaîne LogQL.
    const regex = "(?i)" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query += ` |~ "${regex.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return query;
}
