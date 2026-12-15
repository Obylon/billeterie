"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <section className="message">
      <h1>Le catalogue ne répond pas</h1>
      <p>Le programme n'a pas pu être chargé. Réessayez dans quelques instants.</p>
      <button type="button" className="button" onClick={retry}>Réessayer</button>
    </section>
  );
}
