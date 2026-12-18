// Tableau de bord de supervision : reçoit un état complet toutes les 5 s (Server-Sent Events) et redessine.
// Les noms et les messages venus des services passent toujours par textContent, jamais par innerHTML.

const CHART_APPS = ["web", "api-gateway", "catalog-service", "booking-service", "payment-service", "notification-service"];
const LABELS = {
  web: "Site web",
  "api-gateway": "Passerelle API",
  "catalog-service": "Catalogue",
  "booking-service": "Réservation",
  "payment-service": "Paiement",
  "notification-service": "E-mails",
  ticket: "Billets (QR code)",
  "catalog-db": "Base du catalogue",
  "booking-db": "Base des réservations",
  "payment-db": "Base des paiements",
  mailpit: "Boîte e-mail de test",
};
const RANGE_NAMES = { "1h": "1 heure", "6h": "6 heures", "24h": "24 heures", "7d": "7 jours", "30d": "30 jours" };
const LEVELS = {
  error: { label: "Erreur", icon: "✕", cls: "critical" },
  warn: { label: "Avertissement", icon: "!", cls: "warning" },
  info: { label: "Info", icon: "i", cls: "none" },
  debug: { label: "Débogage", icon: "·", cls: "none" },
};

const label = (app) => LABELS[app] ?? app;
// Le parcours d'achat : couper l'un d'eux empêche de réserver ou de payer.
const CRITICAL = new Set(["web", "api-gateway", "catalog-service", "booking-service", "payment-service", "catalog-db", "booking-db", "payment-db"]);
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
};
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

// ---------------------------------------------------------------- formats (français)
const nf = (opts) => new Intl.NumberFormat("fr-FR", opts);
const fmt = {
  sli: (v) => nf({ style: "percent", minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v),
  pct1: (v) => nf({ style: "percent", maximumFractionDigits: 1 }).format(v),
  pct: (v) => nf({ style: "percent", maximumFractionDigits: v < 0.1 && v > 0 ? 2 : 1 }).format(v),
  sla: (v) => nf({ style: "percent", maximumFractionDigits: 2 }).format(v),
  int: (v) => nf({ maximumFractionDigits: 0 }).format(v),
  rps: (v) => `${nf({ maximumFractionDigits: v < 10 ? 2 : 1 }).format(v)} req/s`,
  ms: (v) => (v >= 1 ? `${nf({ maximumFractionDigits: 2 }).format(v)} s` : `${nf({ maximumFractionDigits: 0 }).format(v * 1000)} ms`),
  cpu: (v) => `${nf({ maximumFractionDigits: v < 0.1 ? 1 : 0 }).format(v * 100)} %`,
  bytes: (v) => {
    if (v >= 1024 ** 3) return `${nf({ maximumFractionDigits: 2 }).format(v / 1024 ** 3)} Go`;
    return `${nf({ maximumFractionDigits: 0 }).format(v / 1024 ** 2)} Mo`;
  },
  euros: (cents) => nf({ style: "currency", currency: "EUR" }).format(cents / 100),
  duration: (seconds) => {
    if (seconds < 1) return "aucune";
    if (seconds < 60) return `${Math.round(seconds)} s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    return `${h} h ${String(minutes % 60).padStart(2, "0")}`;
  },
};

/** Une valeur, ou un tiret expliqué au survol quand la donnée manque. */
function value(v, format, why = "Pas de donnée pour le moment.") {
  if (v === null || v === undefined || !Number.isFinite(v)) {
    const span = el("span", "na", "—");
    span.title = why;
    return span;
  }
  return document.createTextNode(format(v));
}

function badge(kind, icon, text) {
  const b = el("span", `badge ${kind}`);
  b.append(el("span", "badge-icon", icon), el("span", "badge-text", text));
  b.querySelector(".badge-icon").setAttribute("aria-hidden", "true");
  return b;
}
const STATUS = {
  up: () => badge("good", "✓", "Disponible"),
  down: () => badge("critical", "✕", "En panne"),
  none: () => badge("none", "–", "Aucun pod"),
  kept: () => badge("good", "✓", "Tenu"),
  missed: () => badge("critical", "✕", "Non tenu"),
};
/** SLI comparé à l'objectif interne (SLO), puis à l'engagement client (SLA). */
function objectiveLevel(sli, slo, sla) {
  if (sli === null || (slo === null && sla === null)) return null;
  if (slo === null || sli >= slo) return sla === null || sli >= sla ? "kept" : "sla";
  return sla === null || sli >= sla ? "slo" : "sla";
}
function objectiveBadge(level) {
  if (level === "kept") return badge("good", "✓", "Tenus");
  if (level === "slo") return badge("warning", "!", "SLO manqué, SLA tenu");
  if (level === "sla") return badge("critical", "✕", "SLA non tenu");
  return badge("none", "?", "Pas encore mesuré");
}

function budgetClass(v) {
  if (v === null || v === undefined) return "neutral";
  return v >= 0.5 ? "good" : v >= 0.25 ? "warning" : "critical";
}
function setBar(bar, ratio, cls) {
  bar.className = bar.className.replace(/\b(good|warning|critical|neutral)\b/g, "").trim() + ` ${cls}`;
  bar.querySelector(".bar-fill").style.setProperty("width", `${Math.max(0, Math.min(1, ratio ?? 0)) * 100}%`);
}

// ---------------------------------------------------------------- état
const state = { range: "1h", data: null, receivedAt: 0, connected: false, source: null, selectedApp: "", pending: {} };

// ---------------------------------------------------------------- flux en direct
function connect() {
  state.source?.close();
  const source = new EventSource(`/api/stream?range=${encodeURIComponent(state.range)}`);
  state.source = source;
  source.addEventListener("snapshot", (event) => {
    state.connected = true;
    state.data = JSON.parse(event.data);
    state.receivedAt = Date.now();
    render();
  });
  source.addEventListener("failure", (event) => {
    state.connected = true;
    const { error } = JSON.parse(event.data);
    showMissing([`Prometheus ne répond pas : ${error}`]);
  });
  source.addEventListener("open", () => {
    state.connected = true;
    tickLive();
  });
  source.addEventListener("error", () => {
    state.connected = false;
    tickLive();
  });
}

function tickLive() {
  const live = $("live");
  const text = $("live-text");
  live.classList.toggle("is-live", state.connected);
  live.classList.toggle("is-lost", !state.connected && state.receivedAt > 0);
  if (!state.connected) {
    text.textContent = state.receivedAt ? "Connexion perdue, reconnexion…" : "Connexion…";
    return;
  }
  if (!state.receivedAt) {
    text.textContent = "En direct · en attente des données";
    return;
  }
  const seconds = Math.max(0, Math.round((Date.now() - state.receivedAt) / 1000));
  text.textContent = `En direct · mis à jour il y a ${seconds} s`;
}
setInterval(tickLive, 1000);

// ---------------------------------------------------------------- rendu
function render() {
  const d = state.data;
  if (!d) return;
  for (const node of document.querySelectorAll(".range-name")) node.textContent = RANGE_NAMES[d.range] ?? d.range;
  renderVerdict(d);
  showMissing(d.errors);
  renderSla(d);
  renderNowTiles(d);
  renderServices(d);
  renderNodes(d);
  renderStrip(d);
  renderCharts(d);
  renderBusiness(d);
  fillLogApps(d);
  tickLive();
}

function showMissing(errors) {
  const node = $("missing");
  if (!errors?.length) {
    node.hidden = true;
    return;
  }
  node.hidden = false;
  node.textContent = `Certaines données manquent (${errors.length}) : ${errors.slice(0, 3).join(" · ")}${errors.length > 3 ? " …" : ""}`;
}

function renderVerdict(d) {
  // Un service coupé volontairement a aussi up = 0 : il a son propre message, plus bas.
  const down = d.services.filter((s) => s.up === 0 && s.desired !== 0);
  const t = d.total;
  const period = RANGE_NAMES[d.range] ?? d.range;
  let status;
  let icon;
  let title;
  let detail;
  if (down.length) {
    status = "critical";
    icon = "✕";
    title = down.length === 1
      ? `1 service en panne : ${label(down[0].app)}`
      : `${down.length} services en panne : ${down.map((s) => label(s.app)).join(", ")}`;
    detail = t.up === 0
      ? "Le parcours d'achat est interrompu : les clients ne peuvent plus réserver ou payer."
      : "Le parcours d'achat fonctionne toujours, mais ce service ne répond plus.";
  } else if (d.services.some((s) => s.desired === 0)) {
    const stopped = d.services.filter((s) => s.desired === 0);
    status = "warning";
    icon = "⏸";
    title = `${stopped.length === 1 ? "Service coupé" : "Services coupés"} : ${stopped.map((s) => label(s.app)).join(", ")}`;
    detail = stopped.some((s) => CRITICAL.has(s.app))
      ? "Le parcours d'achat est interrompu tant qu'il reste coupé. Cliquez « Démarrer » dans le tableau des services pour le relancer."
      : "Coupé volontairement. Cliquez « Démarrer » dans le tableau des services pour le relancer.";
  } else if (d.nodes?.some((n) => nodeLevel(n) === "critical")) {
    const full = d.nodes.filter((n) => nodeLevel(n) === "critical").map((n) => n.name);
    status = "warning";
    icon = "!";
    title = `Tout fonctionne, mais ${full.length === 1 ? "une machine manque" : "des machines manquent"} de place : ${full.join(", ")}`;
    detail = "Voir la section Machines : mémoire ou disque presque plein. Il faut libérer ou ajouter de l'espace avant que des services tombent.";
  } else if (objectiveLevel(t.sli, t.slo, t.sla) === "sla") {
    status = "critical";
    icon = "✕";
    title = "Tout fonctionne en ce moment, mais l'engagement client (SLA) n'est pas tenu";
    detail = `Sur ${period}, le SLI est de ${fmt.sli(t.sli)} : sous l'engagement de ${fmt.sla(t.sla)} promis aux clients.`;
  } else if (objectiveLevel(t.sli, t.slo, t.sla) === "slo") {
    status = "warning";
    icon = "!";
    title = "Tout fonctionne, l'engagement client (SLA) est tenu, mais l'objectif interne (SLO) est manqué";
    detail = `Sur ${period}, le SLI est de ${fmt.sli(t.sli)} : sous l'objectif de ${fmt.sla(t.slo)}, au-dessus de l'engagement de ${fmt.sla(t.sla)}.`;
  } else if (!d.services.length) {
    status = "warning";
    icon = "?";
    title = "Aucune donnée sur les services";
    detail = "Prometheus ne trouve pas encore les services de la billetterie.";
  } else {
    status = "good";
    icon = "✓";
    title = "Tout fonctionne";
    detail = `${t.servicesUp} services disponibles sur ${t.services}${t.sli !== null ? `, objectifs tenus sur ${period} (${fmt.sli(t.sli)})` : ""}.`;
  }
  $("verdict").className = `verdict status-${status}`;
  $("verdict-icon").textContent = icon;
  $("verdict-title").textContent = title;
  $("verdict-detail").textContent = detail;
}

function renderSla(d) {
  const t = d.total;
  const hero = $("hero-sli");
  hero.replaceChildren(value(t.sli, fmt.sli, "Pas encore assez de mesures sur cette période."));
  $("hero-slo").textContent = t.slo !== null ? fmt.sla(t.slo) : "—";
  $("hero-sla").textContent = t.sla !== null ? fmt.sla(t.sla) : "—";
  $("hero-status").replaceWith(Object.assign(objectiveBadge(objectiveLevel(t.sli, t.slo, t.sla)), { id: "hero-status" }));
  $("fact-avail").replaceChildren(value(t.avail, fmt.sli));
  $("fact-req").replaceChildren(value(t.req, fmt.sli, "La gateway n'a pas encore reçu de requêtes."));
  $("fact-downtime").replaceChildren(value(t.downtime, fmt.duration));
  setBar($("fact-budget-bar"), t.budget, budgetClass(t.budget));
  const allowed = t.slo !== null ? (1 - t.slo) * d.rangeSeconds : null;
  $("fact-budget").textContent = t.budget === null
    ? "Pas encore mesurée."
    : t.budget < 0
      ? `Dépassée : plus de panne que les ${fmt.duration(allowed)} tolérées par le SLO sur la période.`
      : `Il reste ${fmt.pct1(t.budget)} de la marge : ${fmt.duration(Math.max(0, t.budget * allowed))} de panne encore tolérées sur la période (${fmt.duration(allowed)} au total).`;
}

function tile(labelText, content, help) {
  const node = el("div", "tile");
  const v = el("p", "tile-value");
  v.append(content);
  node.append(el("p", "tile-label", labelText), v);
  if (help) node.append(el("p", "tile-help", help));
  return node;
}

function renderNowTiles(d) {
  const t = d.total;
  const errs = t.errorRate;
  const errNode = value(errs, fmt.pct, "Pas de requête en ce moment.");
  $("now-tiles").replaceChildren(
    tile("Services disponibles", document.createTextNode(`${t.servicesUp} / ${t.services}`), "En ce moment."),
    tile("Visiteurs : requêtes/s", value(t.rps, fmt.rps, "Pas de requête en ce moment."), "Reçues par la gateway."),
    tile("Erreurs serveur", errNode, "Part des réponses en échec (5xx)."),
    tile("Temps de réponse", value(t.p95, fmt.ms, "Pas de requête en ce moment."), "95 % des réponses plus rapides."),
    tile("Processeur utilisé", value(t.cpu, fmt.cpu), "Tous les conteneurs (100 % = 1 cœur)."),
    tile("Mémoire utilisée", value(t.memory, fmt.bytes), "Tous les conteneurs."),
  );
}

function renderServices(d) {
  const rows = [...d.services].sort((a, b) => {
    const rank = (s) => (s.desired === 0 ? 1 : s.up === 0 ? 0 : objectiveLevel(s.sli, s.slo, s.sla) === "sla" ? 2 : objectiveLevel(s.sli, s.slo, s.sla) === "slo" ? 3 : 4);
    return rank(a) - rank(b) || label(a.app).localeCompare(label(b.app), "fr");
  });
  const noHttp = "Pas de donnée : ce service n'expose pas ses requêtes.";
  const body = $("services-body");
  body.replaceChildren(...rows.map((s) => {
    const tr = el("tr");
    tr.tabIndex = 0;
    tr.dataset.app = s.app;
    if (s.up === 0 && s.desired !== 0) tr.classList.add("is-down");
    if (s.app === state.selectedApp) tr.classList.add("is-selected");
    tr.setAttribute("aria-label", `${label(s.app)} : voir ses logs`);

    const name = el("td");
    name.append(el("span", "svc-name", label(s.app)), el("span", "svc-id", s.app));
    const stateCell = el("td");
    const pending = pendingAction(s);
    if (s.desired === 0) tr.classList.add("is-stopped");
    stateCell.append(
      pending ? badge("warning", "…", PENDING_TEXT[pending])
        : s.desired === 0 ? badge("none", "⏸", "Coupé")
        : s.up === 1 && s.pods === 0 ? badge("good", "✓", "En veille")
        : s.up === 1 ? STATUS.up() : s.up === 0 ? STATUS.down() : STATUS.none(),
    );

    const sli = el("td");
    const sliWrap = el("div", "cell-bar");
    sliWrap.append(value(s.sli, fmt.sli, "Pas encore assez de mesures."));
    // D'où vient le chiffre : le plus bas des deux SLI est retenu.
    const parts = [];
    if (s.avail !== null) parts.push(`dispo ${fmt.sli(s.avail)}`);
    if (s.req !== null) parts.push(`requêtes ${fmt.sli(s.req)}`);
    if (parts.length) sliWrap.append(el("span", "cell-sub", parts.join(" · ")));
    sli.append(sliWrap);
    const level = objectiveLevel(s.sli, s.slo, s.sla);
    if (level === "sla") sli.classList.add("num-bad");
    const slo = el("td");
    slo.append(value(s.slo, fmt.sla, "Pas d'objectif défini."));
    const sla = el("td");
    sla.append(value(s.sla, fmt.sla, "Pas d'engagement défini."));
    const kept = el("td");
    kept.append(objectiveBadge(level));

    const budget = el("td");
    if (s.budget === null) budget.append(value(null, fmt.pct1, "Pas encore mesurée."));
    else {
      const wrap = el("div", "cell-bar");
      const bar = el("div", "bar");
      bar.append(el("span", "bar-fill"));
      setBar(bar, s.budget, budgetClass(s.budget));
      wrap.append(bar, el("span", "cell-sub", s.budget < 0 ? "dépassée" : fmt.pct1(s.budget)));
      budget.append(wrap);
    }

    const pods = el("td", s.podsReady < s.pods ? "num-bad" : "", `${s.podsReady} / ${s.pods}`);
    const restarts = el("td", s.restarts > 0 ? "num-bad" : "", fmt.int(s.restarts));
    const cpu = el("td");
    cpu.append(value(s.cpu, fmt.cpu, "Aucun conteneur en marche."));

    const memory = el("td");
    if (s.memory === null) memory.append(value(null, fmt.bytes, "Aucun conteneur en marche."));
    else {
      const wrap = el("div", "cell-bar");
      const ratio = s.memoryLimit ? s.memory / s.memoryLimit : null;
      wrap.append(el("span", "", fmt.bytes(s.memory)));
      if (ratio !== null) {
        const bar = el("div", "bar");
        bar.append(el("span", "bar-fill"));
        setBar(bar, ratio, ratio >= 0.9 ? "critical" : ratio >= 0.75 ? "warning" : "neutral");
        bar.title = `${fmt.pct1(ratio)} de la limite (${fmt.bytes(s.memoryLimit)})`;
        wrap.append(bar, el("span", "cell-sub", `${fmt.pct1(ratio)} de ${fmt.bytes(s.memoryLimit)}`));
      }
      memory.append(wrap);
    }

    const rps = el("td");
    rps.append(value(s.rps, fmt.rps, noHttp));
    const errors = el("td", s.errorRate > 0.001 ? "num-bad" : "");
    errors.append(value(s.errorRate, fmt.pct, s.rps === null ? noHttp : "Pas de requête en ce moment."));
    const p95 = el("td");
    p95.append(value(s.p95, fmt.ms, s.rps === null ? noHttp : "Pas de requête en ce moment."));

    const actions = el("td");
    const group = el("div", "actions");
    actions.append(group);
    const kind = d.controllable?.[s.app];
    if (kind) {
      const button = (action, text, cls = "") => {
        const b = el("button", `btn btn-small ${cls}`, text);
        b.type = "button";
        b.dataset.action = action;
        b.disabled = Boolean(pending);
        b.setAttribute("aria-label", `${text} : ${label(s.app)}`);
        return b;
      };
      if (kind === "knative") group.append(button("restart", "Redémarrer"));
      else if (s.desired === 0) group.append(button("start", "Démarrer", "btn-main"));
      else group.append(button("restart", "Redémarrer"), button("stop", "Couper", "btn-danger"));
    }

    tr.append(name, stateCell, actions, sli, slo, sla, kept, budget, pods, restarts, cpu, memory, rps, errors, p95);
    return tr;
  }));
}

// ---------------------------------------------------------------- machines
const levelOf = (ratio) => (ratio === null ? "none" : ratio >= 0.9 ? "critical" : ratio >= 0.8 ? "warning" : "good");
const RANK = { none: 0, good: 1, warning: 2, critical: 3 };
function nodeLevel(n) {
  return [n.memRatio, n.requestedRatio, n.diskRatio].map(levelOf).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "none");
}

/** Ce qu'il faut faire, en clair, pour la ressource la plus pleine. */
function nodeAdvice(n) {
  const advice = [];
  if (levelOf(n.memRatio) !== "good" && n.memRatio !== null) {
    advice.push("Mémoire presque pleine : augmentez v.memory de cette VM dans le Vagrantfile (puis vagrant reload), ou réduisez le nombre de replicas.");
  }
  if (levelOf(n.requestedRatio) !== "good" && n.requestedRatio !== null) {
    advice.push("Les pods ont réservé presque toute la mémoire : un nouveau pod risque de rester en attente. Ajoutez de la mémoire à la VM ou baissez les « requests » des services.");
  }
  if (levelOf(n.diskRatio) !== "good" && n.diskRatio !== null) {
    advice.push("Disque presque plein : supprimez les images inutilisées (sudo crictl rmi --prune sur la VM) ou agrandissez son disque.");
  }
  return advice;
}

function meterRow(labelText, ratio, text, why) {
  const row = el("div", "meter");
  row.append(el("span", "meter-label", labelText));
  if (ratio === null) {
    row.append(value(null, fmt.pct1, why));
    return row;
  }
  const bar = el("div", "bar");
  bar.append(el("span", "bar-fill"));
  const level = levelOf(ratio);
  setBar(bar, ratio, level === "good" ? "neutral" : level);
  const pct = el("strong", level === "critical" ? "num-bad" : "", fmt.pct1(ratio));
  const detail = el("span", "meter-detail");
  detail.append(pct, document.createTextNode(` · ${text}`));
  row.append(bar, detail);
  return row;
}

function renderNodes(d) {
  const nodes = d.nodes ?? [];
  if (!nodes.length) {
    $("nodes").replaceChildren(el("p", "help", "Pas encore de mesure des machines (node-exporter et kube-state-metrics)."));
    return;
  }
  const noExporter = "Pas de mesure : node-exporter ne tourne pas sur cette machine.";
  $("nodes").replaceChildren(...nodes.map((n) => {
    const level = nodeLevel(n);
    const card = el("article", `node node-${level}`);
    const head = el("div", "node-head");
    const title = el("div");
    title.append(el("h3", "", n.name), el("span", "svc-id", n.control ? "Plan de contrôle (master)" : "Worker"));
    head.append(
      title,
      level === "critical" ? badge("critical", "✕", "Presque plein")
        : level === "warning" ? badge("warning", "!", "À surveiller")
        : level === "good" ? badge("good", "✓", "Assez de marge")
        : badge("none", "?", "—"),
    );
    card.append(
      head,
      meterRow("Mémoire utilisée", n.memRatio, n.memUsed !== null ? `${fmt.bytes(n.memUsed)} sur ${fmt.bytes(n.memTotal)}` : "", noExporter),
      meterRow("Mémoire réservée par les pods", n.requestedRatio, n.allocatable !== null ? `${fmt.bytes(n.requested)} sur ${fmt.bytes(n.allocatable)}` : "", "Pas de mesure Kubernetes pour cette machine."),
      meterRow("Disque", n.diskRatio, n.diskUsed !== null ? `${fmt.bytes(n.diskUsed)} sur ${fmt.bytes(n.diskSize)}` : "", noExporter),
    );
    const facts = el("p", "node-facts");
    facts.append(
      document.createTextNode("Processeur : "),
      value(n.cpu, fmt.cpu, noExporter),
      document.createTextNode(n.cores ? ` de ${fmt.int(n.cores)} cœurs` : ""),
      document.createTextNode(" · Pods : "),
      value(n.pods, fmt.int, "Pas de mesure Kubernetes pour cette machine."),
      document.createTextNode(n.podsMax ? ` / ${fmt.int(n.podsMax)}` : ""),
    );
    card.append(facts);
    const advice = nodeAdvice(n);
    if (advice.length) {
      const list = el("ul", "node-advice");
      list.append(...advice.map((text) => el("li", "", text)));
      card.append(list);
    }
    return card;
  }));
}

function selectApp(app) {
  state.selectedApp = app;
  $("log-app").value = app;
  for (const tr of $("services-body").children) tr.classList.toggle("is-selected", tr.dataset.app === app);
  loadLogs();
  $("logs-section").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("services-body").addEventListener("click", (event) => {
  const tr = event.target.closest("tr[data-app]");
  const button = event.target.closest("button[data-action]");
  if (button && tr) return askAction(tr.dataset.app, button.dataset.action);
  if (tr) selectApp(tr.dataset.app);
});
$("services-body").addEventListener("keydown", (event) => {
  if (event.target.closest("button")) return;
  const tr = event.target.closest("tr[data-app]");
  if (tr && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    selectApp(tr.dataset.app);
  }
});

// ---------------------------------------------------------------- couper / démarrer / redémarrer
const PENDING_TEXT = { stop: "Arrêt en cours…", start: "Démarrage…", restart: "Redémarrage…" };
const ACTIONS = {
  stop: {
    title: (app) => `Couper ${label(app)} ?`,
    text: "Tous ses pods vont s'arrêter. Il reste coupé jusqu'à ce que vous cliquiez « Démarrer » (un terraform apply de ce service le relance aussi).",
    ok: "Couper",
    cls: "btn-danger",
  },
  start: {
    title: (app) => `Démarrer ${label(app)} ?`,
    text: "Ses pods sont relancés, avec le même nombre qu'avant l'arrêt. Il faut compter jusqu'à une minute avant qu'il soit prêt.",
    ok: "Démarrer",
    cls: "btn-main",
  },
  restart: {
    title: (app) => `Redémarrer ${label(app)} ?`,
    text: (app) => state.data?.controllable?.[app] === "knative"
      ? "Knative crée une nouvelle révision : de nouveaux pods démarrent, le trafic bascule dessus, puis les anciens s'arrêtent. Si la fonction est en veille, elle redémarre à la prochaine demande."
      : "Ses pods sont remplacés un par un : avec 2 pods ou plus, le service reste disponible pendant l'opération.",
    ok: "Redémarrer",
    cls: "btn-main",
  },
};

/** Une action vient d'être lancée : on l'affiche jusqu'à ce que les mesures la montrent (1 min au plus). */
function pendingAction(s) {
  const p = state.pending[s.app];
  if (!p) return null;
  const done = p.action === "stop" ? s.desired === 0 : p.action === "start" ? s.desired > 0 && s.up === 1 : s.up === 1 && Date.now() - p.at > 15_000;
  if (done || Date.now() - p.at > 60_000) {
    delete state.pending[s.app];
    return null;
  }
  return p.action;
}

function actionMessage(text, kind = "") {
  const node = $("action-msg");
  node.hidden = !text;
  node.className = `action-msg ${kind}`;
  node.textContent = text;
}

function askAction(app, action) {
  const spec = ACTIONS[action];
  const dialog = $("confirm");
  $("confirm-title").textContent = spec.title(app);
  $("confirm-text").textContent = typeof spec.text === "function" ? spec.text(app) : spec.text;
  const warn = $("confirm-warn");
  warn.hidden = !(action === "stop" && CRITICAL.has(app));
  warn.textContent = "Ce service fait partie du parcours d'achat : tant qu'il est coupé, les clients ne peuvent plus réserver ou payer, et la panne compte dans le SLI.";
  const ok = $("confirm-ok");
  ok.textContent = spec.ok;
  ok.className = `btn ${spec.cls}`;
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue === "ok") runAction(app, action);
  };
  dialog.showModal();
  dialog.querySelector('button[value="cancel"]').focus();
}

async function runAction(app, action) {
  state.pending[app] = { action, at: Date.now() };
  if (state.data) renderServices(state.data);
  actionMessage(`${ACTIONS[action].ok} : ${label(app)}…`);
  try {
    const response = await fetch(`/api/services/${encodeURIComponent(app)}/${action}`, { method: "POST", headers: { "X-Supervision": "1" } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    const done = { stop: "coupé", start: "démarré", restart: "redémarré" }[action];
    actionMessage(`${label(app)} : ${done}. Le tableau se met à jour dans quelques secondes.`, "good");
  } catch (error) {
    delete state.pending[app];
    if (state.data) renderServices(state.data);
    actionMessage(`Impossible : ${error.message}`, "critical");
  }
}

// ---------------------------------------------------------------- frise de disponibilité
function timeFormatter(rangeSeconds) {
  return rangeSeconds > 86400
    ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
}
function axisFormatter(rangeSeconds) {
  return rangeSeconds > 86400
    ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" })
    : new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function stripSvg(points, start, end, step) {
  const width = 1000;
  const s = svg("svg", { viewBox: `0 0 ${width} 14`, preserveAspectRatio: "none", role: "img" });
  s.append(svg("rect", { class: "seg-none", x: 0, y: 0, width, height: 14, rx: 3 }));
  const x = (t) => ((t - start) / (end - start)) * width;
  let run = null;
  const flush = () => {
    if (!run) return;
    s.append(svg("rect", { class: run.v >= 1 ? "seg-up" : "seg-down", x: x(run.from), y: 0, width: Math.max(1, x(run.to) - x(run.from)), height: 14 }));
    run = null;
  };
  for (const [t, v] of points) {
    const on = v >= 1 ? 1 : 0;
    if (run && run.v === on && t - run.to <= step * 1.5) run.to = t + step;
    else {
      flush();
      run = { v: on, from: t, to: t + step };
    }
  }
  flush();
  return s;
}

function renderStrip(d) {
  const end = d.at / 1000;
  const start = end - d.rangeSeconds;
  const rows = [];
  const fmtTime = axisFormatter(d.rangeSeconds);
  const add = (name, points, isTotal) => {
    const row = el("div", `strip-row${isTotal ? " total" : ""}`);
    const n = el("span", "strip-name", name);
    n.title = name;
    const down = points.filter(([, v]) => v < 1).length;
    const graphic = stripSvg(points, start, end, d.step);
    graphic.setAttribute("aria-label", `${name} : ${points.length ? (down ? `${down} mesure(s) en panne` : "toujours disponible") : "aucun pod sur la période"}`);
    row.append(n, graphic);
    rows.push(row);
  };
  add("Billetterie (total)", d.series.totalUp ?? [], true);
  const apps = Object.keys(d.series.up ?? {}).sort((a, b) => label(a).localeCompare(label(b), "fr"));
  for (const app of apps) add(label(app), d.series.up[app], false);

  const axis = el("div", "strip-axis");
  axis.setAttribute("aria-hidden", "true");
  for (let i = 0; i <= 4; i++) axis.append(el("span", "", fmtTime.format(new Date((start + ((end - start) * i) / 4) * 1000))));

  const legend = el("div", "legend");
  for (const [cls, text] of [["up", "Disponible"], ["down", "En panne"], ["none", "Aucun pod / pas de mesure"]]) {
    const item = el("span", "legend-item");
    item.append(el("span", `key-box ${cls}`), document.createTextNode(text));
    legend.append(item);
  }
  $("strip").replaceChildren(...rows, axis, legend);
}

// ---------------------------------------------------------------- graphiques en courbes
const CHARTS = {
  rps: { format: fmt.rps, axis: (v) => nf({ maximumFractionDigits: 1 }).format(v), empty: "Aucune requête mesurée sur la période." },
  p95: { format: fmt.ms, axis: (v) => (v >= 1 ? `${nf({ maximumFractionDigits: 1 }).format(v)} s` : `${nf({ maximumFractionDigits: 0 }).format(v * 1000)} ms`), empty: "Aucune requête mesurée sur la période." },
  cpu: { format: fmt.cpu, axis: (v) => `${nf({ maximumFractionDigits: 0 }).format(v * 100)} %`, empty: "Pas de mesure du processeur." },
  memory: { format: fmt.bytes, axis: (v) => fmt.bytes(v), empty: "Pas de mesure de la mémoire." },
};
const hover = {}; // graphique → instant survolé (secondes), pour le garder d'un rafraîchissement à l'autre

function niceMax(max) {
  if (!(max > 0)) return 1;
  const exp = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * exp >= max) return m * exp;
  return 10 * exp;
}

function renderCharts(d) {
  for (const kind of Object.keys(CHARTS)) drawChart(kind, d);
}

function drawChart(kind, d) {
  const figure = $(`chart-${kind}`);
  const spec = CHARTS[kind];
  const data = d.series[kind] ?? {};
  const apps = CHART_APPS.filter((app) => data[app]?.length);
  let plot = figure.querySelector(".chart-plot");
  if (!plot) {
    plot = el("div", "chart-plot");
    const tooltip = el("div", "tooltip");
    tooltip.hidden = true;
    plot.append(tooltip);
    const legend = el("div", "legend");
    const details = el("details", "values");
    details.append(el("summary", "", "Voir les valeurs"));
    figure.append(plot, legend, details);
    bindHover(kind, plot);
  }
  const width = Math.max(260, plot.clientWidth || 600);
  const height = plot.clientHeight || 220;
  const m = { top: 8, right: 12, bottom: 24, left: 58 };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  const end = d.at / 1000;
  const start = end - d.rangeSeconds;
  const all = apps.flatMap((app) => data[app].map(([, v]) => v)).filter(Number.isFinite);
  const yMax = niceMax(Math.max(0, ...all));
  const x = (t) => m.left + ((t - start) / (end - start)) * w;
  const y = (v) => m.top + h - (v / yMax) * h;

  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": figure.querySelector("h3").textContent });
  const grid = svg("g", { class: "grid" });
  for (let i = 0; i <= 4; i++) {
    const v = (yMax * i) / 4;
    grid.append(svg("line", { x1: m.left, x2: m.left + w, y1: y(v), y2: y(v) }));
    const label_ = svg("text", { class: "tick", x: m.left - 8, y: y(v) + 4, "text-anchor": "end" });
    label_.textContent = spec.axis(v);
    root.append(label_);
  }
  root.prepend(grid);
  root.append(svg("line", { class: "axis", x1: m.left, x2: m.left + w, y1: m.top + h, y2: m.top + h }));
  const fmtTime = axisFormatter(d.rangeSeconds);
  const tickCount = width < 420 ? 3 : 5;
  for (let i = 0; i < tickCount; i++) {
    const t = start + ((end - start) * i) / (tickCount - 1);
    const tick = svg("text", { class: "tick", x: x(t), y: height - 6, "text-anchor": i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle" });
    tick.textContent = fmtTime.format(new Date(t * 1000));
    root.append(tick);
  }

  if (!apps.length) {
    const msg = svg("text", { class: "empty", x: m.left + w / 2, y: m.top + h / 2, "text-anchor": "middle" });
    msg.textContent = spec.empty;
    root.append(msg);
  }
  for (const app of apps) {
    const cls = `line s${CHART_APPS.indexOf(app) + 1}`;
    let path = "";
    let prev = null;
    for (const [t, v] of data[app]) {
      if (!Number.isFinite(v)) {
        prev = null;
        continue;
      }
      // Un trou de plus de deux pas : la courbe s'interrompt au lieu de relier deux mesures lointaines.
      path += `${prev !== null && t - prev <= d.step * 2 ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`;
      prev = t;
    }
    root.append(svg("path", { class: cls, d: path }));
  }
  const cross = svg("g", { class: "crosshair" });
  root.append(cross);
  plot.querySelector("svg")?.remove();
  plot.prepend(root);
  plot._chart = { kind, data, apps, x, y, start, end, m, w, h, cross, spec, rangeSeconds: d.rangeSeconds };

  // Légende : clés en trait, toujours dans l'ordre fixe des services.
  const legend = figure.querySelector(".legend");
  legend.replaceChildren(...apps.map((app) => {
    const item = el("span", "legend-item");
    item.append(el("span", `key-line s${CHART_APPS.indexOf(app) + 1}`), document.createTextNode(label(app)));
    return item;
  }));

  // Vue tableau : dernière valeur, moyenne et maximum de chaque service.
  const details = figure.querySelector("details");
  const table = el("table");
  const head = el("tr");
  for (const text of ["Service", "Dernière valeur", "Moyenne", "Maximum"]) head.append(el("th", "", text));
  table.append(head);
  for (const app of apps) {
    const vals = data[app].map(([, v]) => v).filter(Number.isFinite);
    const row = el("tr");
    row.append(
      el("td", "", label(app)),
      el("td", "", vals.length ? spec.format(vals.at(-1)) : "—"),
      el("td", "", vals.length ? spec.format(vals.reduce((a, b) => a + b, 0) / vals.length) : "—"),
      el("td", "", vals.length ? spec.format(Math.max(...vals)) : "—"),
    );
    table.append(row);
  }
  details.querySelector("table")?.remove();
  details.append(table);

  if (hover[kind] !== undefined) showCrosshair(plot, hover[kind]);
}

function nearest(points, t) {
  let best = null;
  for (const p of points) if (Number.isFinite(p[1]) && (best === null || Math.abs(p[0] - t) < Math.abs(best[0] - t))) best = p;
  return best;
}

function showCrosshair(plot, t) {
  const c = plot._chart;
  if (!c || !c.apps.length) return;
  // L'instant mesuré le plus proche, d'après la première série.
  const snap = nearest(c.data[c.apps[0]], t);
  if (!snap) return;
  const at = snap[0];
  const px = c.x(at);
  c.cross.replaceChildren(svg("line", { class: "cross", x1: px, x2: px, y1: c.m.top, y2: c.m.top + c.h }));
  const rows = [];
  for (const app of c.apps) {
    const p = nearest(c.data[app], at);
    if (!p || Math.abs(p[0] - at) > 1) continue;
    const idx = CHART_APPS.indexOf(app) + 1;
    c.cross.append(svg("circle", { class: `dot s${idx}`, cx: px, cy: c.y(p[1]), r: 4 }));
    rows.push({ app, v: p[1], idx });
  }
  rows.sort((a, b) => b.v - a.v);
  const tooltip = plot.querySelector(".tooltip");
  const time = timeFormatter(c.rangeSeconds).format(new Date(at * 1000));
  tooltip.replaceChildren(el("span", "tooltip-time", time), ...rows.map(({ app, v, idx }) => {
    const row = el("div", "tooltip-row");
    row.append(el("span", `key-line s${idx}`), el("strong", "", c.spec.format(v)), el("span", "", label(app)));
    return row;
  }));
  tooltip.hidden = false;
  const box = plot.clientWidth;
  const tipWidth = tooltip.offsetWidth || 180;
  const left = px + 14 + tipWidth > box ? px - 14 - tipWidth : px + 14;
  tooltip.style.setProperty("left", `${Math.max(0, left)}px`);
}

function hideCrosshair(kind, plot) {
  delete hover[kind];
  plot._chart?.cross.replaceChildren();
  plot.querySelector(".tooltip").hidden = true;
}

function bindHover(kind, plot) {
  const move = (event) => {
    const c = plot._chart;
    if (!c) return;
    const rect = plot.getBoundingClientRect();
    const px = Math.min(Math.max(event.clientX - rect.left, c.m.left), c.m.left + c.w);
    const t = c.start + ((px - c.m.left) / c.w) * (c.end - c.start);
    hover[kind] = t;
    showCrosshair(plot, t);
  };
  plot.addEventListener("pointermove", move);
  plot.addEventListener("pointerdown", move);
  plot.addEventListener("pointerleave", () => hideCrosshair(kind, plot));
}

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => state.data && renderCharts(state.data), 150);
}).observe(document.querySelector(".charts"));

// ---------------------------------------------------------------- activité
function renderBusiness(d) {
  const b = d.business;
  $("business").replaceChildren(
    tile("Places bloquées", document.createTextNode(fmt.int(b.held)), "En attente de paiement (15 min)."),
    tile("Places payées", document.createTextNode(fmt.int(b.confirmed)), "Réservations confirmées."),
    tile("Places libérées", document.createTextNode(fmt.int(b.cancelled)), "Annulées par les clients."),
    tile("Réservations expirées", document.createTextNode(fmt.int(b.expired)), "Non payées à temps."),
    tile("Encaissé", document.createTextNode(fmt.euros(b.paidCents)), "Paiements Stripe (test)."),
    tile("Remboursé", document.createTextNode(fmt.euros(b.refundedCents)), "Annulations et retards."),
    tile("E-mails envoyés", document.createTextNode(fmt.int(b.emailsSent)), "Confirmations, remboursements."),
    tile("E-mails en échec", document.createTextNode(fmt.int(b.emailsFailed)), b.emailsFailed ? "Abandonnés après plusieurs essais." : "Aucun échec."),
  );
}

// ---------------------------------------------------------------- logs
let logsPaused = false;
let logsTimer;
let pendingLogs = null;

function fillLogApps(d) {
  const select = $("log-app");
  const known = new Set([...select.options].map((o) => o.value));
  const apps = d.services.map((s) => s.app).sort((a, b) => label(a).localeCompare(label(b), "fr"));
  for (const app of apps) {
    if (known.has(app)) continue;
    const option = el("option", "", label(app));
    option.value = app;
    select.append(option);
  }
}

async function loadLogs() {
  const params = new URLSearchParams({ app: $("log-app").value, level: $("log-level").value, q: $("log-text").value.trim(), since: "3600" });
  try {
    const response = await fetch(`/api/logs?${params}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    pendingLogs = body.lines;
    if (!logsPaused) drawLogs();
    $("logs-state").textContent = logsPaused ? "En pause pendant le survol" : `${body.lines.length} ligne(s), mises à jour en direct`;
  } catch (error) {
    $("logs-state").textContent = `Logs indisponibles : ${error.message}`;
  }
}

const logTime = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
function drawLogs() {
  if (!pendingLogs) return;
  const list = $("logs");
  if (!pendingLogs.length) {
    list.replaceChildren(el("li", "empty-row", "Aucune ligne ne correspond à ces filtres sur l'heure écoulée."));
    return;
  }
  list.replaceChildren(...pendingLogs.map((entry) => {
    const level = LEVELS[entry.level] ?? { label: entry.level || "—", icon: "·", cls: "none" };
    const li = el("li", `lvl-${entry.level || "none"}`);
    const lvl = el("span");
    lvl.append(badge(level.cls, level.icon, level.label));
    const app = el("span", "log-app", label(entry.app));
    app.title = entry.pod || entry.app;
    li.append(el("span", "log-time", logTime.format(new Date(entry.time))), app, lvl, el("span", "log-line", entry.line));
    return li;
  }));
}

const logs = $("logs");
logs.addEventListener("pointerenter", () => {
  logsPaused = true;
  $("logs-state").textContent = "En pause pendant le survol";
});
logs.addEventListener("pointerleave", () => {
  logsPaused = false;
  drawLogs();
  loadLogs();
});

function scheduleLogs() {
  clearInterval(logsTimer);
  logsTimer = setInterval(loadLogs, 5000);
  loadLogs();
}
$("log-filters").addEventListener("submit", (event) => event.preventDefault());
$("log-app").addEventListener("change", () => {
  state.selectedApp = $("log-app").value;
  for (const tr of $("services-body").children) tr.classList.toggle("is-selected", tr.dataset.app === state.selectedApp);
  scheduleLogs();
});
$("log-level").addEventListener("change", scheduleLogs);
let typing;
$("log-text").addEventListener("input", () => {
  clearTimeout(typing);
  typing = setTimeout(scheduleLogs, 400);
});

// ---------------------------------------------------------------- période
for (const button of document.querySelectorAll(".range button")) {
  button.addEventListener("click", () => {
    state.range = button.dataset.range;
    for (const b of document.querySelectorAll(".range button")) b.setAttribute("aria-checked", String(b === button));
    state.receivedAt = 0;
    connect();
  });
}

connect();
scheduleLogs();
