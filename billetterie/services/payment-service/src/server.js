import { buildApp } from "./app.js";
import { bookingClient, notificationClient } from "./clients.js";
import { createPool, migrate } from "./db.js";
import { stripeGateway } from "./stripe.js";

const env = process.env;
const config = {
  port: Number(env.PORT ?? 8083),
  databaseUrl:
    env.DATABASE_URL ??
    `postgres://${env.DB_USER ?? "payment"}:${encodeURIComponent(env.DB_PASSWORD ?? "payment")}@${env.DB_HOST ?? "localhost"}:${env.DB_PORT ?? 5434}/${env.DB_NAME ?? "payment"}`,
  bookingUrl: env.BOOKING_URL ?? "http://localhost:8082",
  notificationUrl: env.NOTIFICATION_URL ?? "",
  siteUrl: (env.SITE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  stripeKey: env.STRIPE_SECRET_KEY ?? "",
};

const pool = createPool(config);
const app = buildApp({
  pool,
  bookings: bookingClient(config.bookingUrl),
  notifications: notificationClient(config.notificationUrl, { warn: (...args) => app.log.warn(...args) }),
  gateway: config.stripeKey ? stripeGateway(config.stripeKey) : null,
  siteUrl: config.siteUrl,
});
if (!config.stripeKey) app.log.warn("STRIPE_SECRET_KEY absente : le paiement en ligne est désactivé");

await migrate(pool, app.log);
await app.listen({ host: "0.0.0.0", port: config.port });

// Suit les paiements en cours : confirme ceux faits onglet fermé, ferme les sessions dont le délai est écoulé.
const sweeper = setInterval(() => app.sweep().catch((error) => app.log.warn({ err: error }, "Suivi des paiements")), 15_000);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, async () => {
    clearInterval(sweeper);
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
