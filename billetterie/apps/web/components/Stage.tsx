"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { EventSummary } from "@/lib/api";
import { lightStage } from "@/lib/categories";
import { formatPrice, formatRun } from "@/lib/format";
import { eventImage } from "@/lib/images";
import { SceneBoundary } from "./SceneBoundary";
import { useOnScreen } from "./useOnScreen";

const TicketWheel = dynamic(() => import("./TicketWheel"), { ssr: false });

const PIXELS_PER_TICKET = 220;
const TEAR_MS = 680;

export function Stage({ events, lit }: { events: EventSummary[]; lit: boolean }) {
  const router = useRouter();
  const still = useReducedMotion() ?? false;
  const section = useRef<HTMLElement>(null);
  const visible = useOnScreen(section);
  const target = useRef(0);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [torn, setTorn] = useState(false);
  const focused = events[index];
  const href = `/evenements/${focused.slug}`;

  // Le fond prend la couleur du billet de face, sauf si un filtre de catégorie l'a déjà choisie.
  useEffect(() => {
    if (lit) lightStage(focused.category);
  }, [lit, focused.category]);

  const settle = (value: number) => {
    target.current = value;
    const rounded = Math.round(value) % events.length;
    setIndex(rounded < 0 ? rounded + events.length : rounded);
  };

  const open = () => {
    if (torn) return;
    if (still) return router.push(href);
    router.prefetch(href);
    setTorn(true);
    setTimeout(() => router.push(href), TEAR_MS);
  };

  const onLink = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    open();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (torn || event.button !== 0) return;
    drag.current = { x: event.clientX, from: target.current };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    settle(drag.current.from - (event.clientX - drag.current.x) / PIXELS_PER_TICKET);
  };
  const onPointerEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    settle(Math.round(target.current));
  };

  return (
    <section ref={section} className="stage" aria-label="À l'affiche">
      <AnimatePresence initial={false}>
        <motion.div
          key={focused.id}
          className="backdrop"
          style={{ backgroundImage: eventImage(focused.slug) ? `url(${eventImage(focused.slug)})` : undefined }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: still ? 0 : 1.1 }}
          aria-hidden="true"
        />
      </AnimatePresence>
      <div
        className="stage-scene"
        aria-hidden="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerLeave={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <SceneBoundary>
          <TicketWheel
            events={events}
            target={target}
            torn={torn}
            active={visible}
            still={still}
            onSelect={(offset) => (offset === 0 ? open() : settle(Math.round(target.current) + offset))}
          />
        </SceneBoundary>
      </div>

      <div className="stage-copy">
        <p className="eyebrow">À l'affiche cette saison</p>
        <h1 className="stage-title">
          <span>Détachez </span>
          <span>votre </span>
          <span>soirée</span>
        </h1>
        <div className="stage-focus" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={focused.id}
              initial={{ opacity: 0, y: still ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <p className="stage-name">{focused.title}</p>
              <p>{focused.performer}</p>
              <p>{focused.venue}, {focused.city}</p>
              <p>
                {formatRun(focused.nextDate, focused.lastDate, focused.performanceCount)}
                {focused.priceFromCents != null && `, dès ${formatPrice(focused.priceFromCents)}`}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="stage-actions">
          <Link href={href} onClick={onLink} className="button">Voir les dates</Link>
          <button type="button" className="round" aria-label="Billet précédent" onClick={() => settle(Math.round(target.current) - 1)}>
            <Chevron flip />
          </button>
          <button type="button" className="round" aria-label="Billet suivant" onClick={() => settle(Math.round(target.current) + 1)}>
            <Chevron />
          </button>
        </div>
      </div>
    </section>
  );
}

function Chevron({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
