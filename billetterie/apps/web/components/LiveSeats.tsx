"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Seats = { remaining: number; held: number };

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/**
 * Places restantes, mises à jour toutes les 5 secondes : elles baissent quand quelqu'un réserve,
 * remontent quand une réservation est annulée ou n'est pas payée à temps.
 */
export function LiveSeats({ performanceId, initial }: { performanceId: string; initial?: Seats | null }) {
  const router = useRouter();
  const [seats, setSeats] = useState<Seats | null>(initial ?? null);
  const last = useRef(initial?.remaining);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/disponibilite/${performanceId}`, { cache: "no-store" });
        if (!response.ok || !active) return;
        const next: Seats = await response.json();
        // Complet tout à l'heure, des places sont revenues : la page repasse en vente.
        if (last.current === 0 && next.remaining > 0) router.refresh();
        last.current = next.remaining;
        setSeats(next);
      } catch {
        // Réseau coupé : le dernier chiffre connu reste affiché.
      }
    };
    if (!initial) load();
    const timer = setInterval(load, 5000);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [performanceId, initial, router]);

  if (!seats) return null;
  const { remaining, held } = seats;
  return (
    <span className={remaining <= 20 ? "seats seats-low" : "seats"} aria-live="polite">
      <span className="seats-dot" aria-hidden="true" />
      {remaining === 0 ? "Complet" : `${plural(remaining, "place")} restante${remaining > 1 ? "s" : ""}`}
      {held > 0 && <span className="seats-held"><span className="seats-sep"> · </span>{plural(held, "place")} en cours de paiement</span>}
    </span>
  );
}
