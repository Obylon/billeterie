"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useTransition } from "react";
import type { CategoryCount, EventPage, EventSummary } from "@/lib/api";
import { CATEGORIES, type Category, lightStage } from "@/lib/categories";
import { dateParts, formatPrice, formatRun } from "@/lib/format";
import { eventImage } from "@/lib/images";
import { PAGE_SIZE } from "@/lib/pagination";


type Props = {
  page: EventPage;
  categories: CategoryCount[];
  cities: string[];
  selected?: Category;
};

export function Programme({ page, categories, cities, selected }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selected) lightStage(selected);
  }, [selected]);
  useEffect(() => () => clearTimeout(typing.current), []);

  const update = (changes: Record<string, string>) => {
    // L'URL réelle, pas celle du dernier rendu : deux changements rapprochés ne s'écrasent pas.
    const next = new URLSearchParams(window.location.search);
    if (!("n" in changes)) next.delete("n");
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const url = next.size ? `${pathname}?${next}` : pathname;
    startTransition(() => router.replace(url, { scroll: false }));
  };

  const reset = () => {
    clearTimeout(typing.current);
    if (search.current) search.current.value = "";
    startTransition(() => router.replace(pathname, { scroll: false }));
  };

  return (
    <section id="programme" className="programme" aria-labelledby="programme-title">
      <header className="programme-head">
        <p className="eyebrow">Toute la saison</p>
        <h2 id="programme-title">Le <em>programme</em></h2>
        <p className="programme-lede">
          Concerts, théâtre, danse, opéra : flânez parmi les spectacles à venir et laissez-vous tenter par une soirée.
        </p>
      </header>

      <div className="filters">
        <div className="chips" role="group" aria-label="Genre">
          <button type="button" aria-pressed={!selected} onClick={() => update({ categorie: "" })}>Tout</button>
          {categories.map(({ category, events }) => (
            <button
              key={category}
              type="button"
              aria-pressed={selected === category}
              style={{ "--gel": CATEGORIES[category].gel } as CSSProperties}
              onClick={() => update({ categorie: selected === category ? "" : category })}
            >
              {CATEGORIES[category].plural} <small>{events}</small>
            </button>
          ))}
        </div>
        <div className="fields">
          <label>
            <span>Titre ou artiste</span>
            <input
              ref={search}
              type="search"
              maxLength={100}
              defaultValue={params.get("q") ?? ""}
              onChange={({ target }) => {
                clearTimeout(typing.current);
                typing.current = setTimeout(() => update({ q: target.value.trim() }), 300);
              }}
            />
          </label>
          <label>
            <span>Ville</span>
            <select value={params.get("ville") ?? ""} onChange={({ target }) => update({ ville: target.value })}>
              <option value="">Toutes les villes</option>
              {cities.map((city) => <option key={city}>{city}</option>)}
            </select>
          </label>
          <label>
            <span>Période</span>
            <select value={params.get("periode") ?? ""} onChange={({ target }) => update({ periode: target.value })}>
              <option value="">Toutes les dates</option>
              <option value="7">7 prochains jours</option>
              <option value="30">30 prochains jours</option>
            </select>
          </label>
        </div>
      </div>

      <p className="count" role="status">
        {page.total === 0 ? "Aucun spectacle" : `${page.total} spectacle${page.total > 1 ? "s" : ""}`}
      </p>

      {page.total === 0 ? (
        <div className="empty">
          <p>Aucun spectacle ne correspond à ces critères. Élargissez la période ou changez de ville.</p>
          <button type="button" className="button" onClick={reset}>Effacer les filtres</button>
        </div>
      ) : (
        <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 420, damping: 38 }}>
          <ul className="cards" aria-busy={pending}>
            <AnimatePresence initial={false} mode="popLayout">
              {page.items.map((event) => (
                <motion.li
                  key={event.id}
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <Card event={event} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </MotionConfig>
      )}

      {page.items.length < page.total && page.size < 100 && (
        <button
          type="button"
          className="button more"
          disabled={pending}
          onClick={() => update({ n: String(page.size + PAGE_SIZE) })}
        >
          Afficher plus de spectacles
        </button>
      )}
    </section>
  );
}

function Card({ event }: { event: EventSummary }) {
  const { day, month, weekday } = dateParts(event.nextDate);
  const category = CATEGORIES[event.category];
  const image = eventImage(event.slug);
  return (
    <Link href={`/evenements/${event.slug}`} className="card" style={{ "--gel": category.gel } as CSSProperties}>
      <span className="card-media">
        {image && <img src={image} alt="" loading="lazy" decoding="async" />}
        <span className="card-tag">{category.label}</span>
        <span className="card-date">
          <span className="card-weekday">{weekday}</span>
          <span className="card-day">{day}</span>
          <span className="card-month">{month}</span>
        </span>
      </span>
      <span className="card-body">
        <span className="card-title">{event.title}</span>
        <span className="card-performer">{event.performer}</span>
        <span className="card-meta">
          <span>{event.venue}, {event.city}</span>
          <span>{formatRun(event.nextDate, event.lastDate, event.performanceCount)}</span>
        </span>
        {event.priceFromCents != null && <span className="card-price">dès {formatPrice(event.priceFromCents)}</span>}
      </span>
    </Link>
  );
}
