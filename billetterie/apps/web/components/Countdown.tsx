"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

// Arrondi au-dessus : 0:00 ne s'affiche qu'une fois l'échéance réellement passée.
const left = (until: string) => Math.max(0, Math.ceil((new Date(until).getTime() - Date.now()) / 1000));

/** Temps restant pour payer avant que les places bloquées ne repartent en vente. */
export function Countdown({ until }: { until: string }) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(() => left(until));

  useEffect(() => {
    let waited = 0;
    const timer = setInterval(() => {
      const next = left(until);
      setSeconds(next);
      // Délai écoulé : la page est rechargée depuis le serveur (puis toutes les 5 s si l'horloge
      // de l'appareil avance un peu sur celle du serveur).
      if (next === 0 && waited++ % 5 === 0) router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [until, router]);

  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return (
    <span className={seconds < 120 ? "countdown countdown-low" : "countdown"} role="timer" aria-live="off">
      {minutes}:{rest}
    </span>
  );
}
