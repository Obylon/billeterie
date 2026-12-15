"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useMemo, useRef } from "react";
import { type Group, MathUtils } from "three";
import type { EventSummary } from "@/lib/api";
import { StageLights, Ticket3D } from "./Ticket3D";

const STEP = 0.44;
const RADIUS = 4.6;

type Props = {
  events: EventSummary[];
  /** Position visée sur la roue : un entier par billet, sans borne. */
  target: RefObject<number>;
  torn: boolean;
  active: boolean;
  still: boolean;
  onSelect: (offset: number) => void;
};

/** Distance signée la plus courte entre un billet et l'avant de la roue. */
const wrap = (value: number, count: number) => value - count * Math.round(value / count);

function Wheel({ events, target, torn, still, onSelect }: Omit<Props, "active">) {
  const items = useRef<(Group | null)[]>([]);
  const position = useRef(still ? 0 : -2.5);
  const flex = useRef(0);
  const wide = useThree(({ size }) => size.width > 860);
  const viewport = useThree(({ viewport }) => viewport);
  const tickets = useMemo(() => events.map((event) => ({ ...event, date: event.nextDate })), [events]);

  useFrame(({ pointer, clock }, delta) => {
    const before = position.current;
    position.current = still
      ? target.current
      : MathUtils.damp(before, target.current, 5, Math.min(delta, 0.05));
    const speed = delta > 0 ? (position.current - before) / delta : 0;
    flex.current = MathUtils.damp(flex.current, MathUtils.clamp(Math.abs(speed) * 0.16, 0, 0.7), 8, delta);

    items.current.forEach((item, i) => {
      if (!item) return;
      const offset = wrap(i - position.current, events.length);
      const angle = offset * STEP;
      const front = Math.max(0, 1 - Math.abs(offset));
      // Sur grand écran, les billets passés descendent sous la scène pour laisser la place au texte.
      const trapdoor = wide ? MathUtils.smoothstep(-offset, 1.05, 1.9) : 0;
      item.visible = Math.abs(angle) < 1.5 && trapdoor < 1;
      item.position.set(
        Math.sin(angle) * RADIUS,
        (still ? 0 : Math.sin(clock.elapsedTime * 0.8 + i * 1.7) * 0.05) - trapdoor * 7,
        Math.cos(angle) * RADIUS - RADIUS + front * 0.55,
      );
      const tilt = still ? 0 : front;
      item.rotation.set(
        -pointer.y * 0.16 * tilt,
        angle * 0.75 + pointer.x * 0.28 * tilt,
        (1 - front) * (i % 2 ? 0.07 : -0.06) - front * 0.035,
      );
    });
  });

  return (
    <group
      position={[wide ? viewport.width * 0.24 : 0, 0, 0]}
      scale={wide ? Math.min(1, viewport.width / 7) : 1.1}
    >
      {tickets.map((ticket, i) => (
        <group
          key={ticket.id}
          ref={(node) => { items.current[i] = node; }}
          onClick={(event) => {
            event.stopPropagation();
            // event.delta : pixels parcourus depuis l'appui. Au-delà, c'est un glissement.
            if (event.delta < 6) onSelect(Math.round(wrap(i - position.current, events.length)));
          }}
        >
          <Ticket3D
            ticket={ticket}
            flex={flex}
            phase={i}
            still={still}
            torn={torn && wrap(i - Math.round(target.current), events.length) === 0}
          />
        </group>
      ))}
    </group>
  );
}

export default function TicketWheel({ active, ...props }: Props) {
  return (
    <Canvas flat dpr={[1, 2]} camera={{ position: [0, 0, 6.4], fov: 36 }} frameloop={active ? "always" : "never"}>
      <StageLights />
      <Wheel {...props} />
    </Canvas>
  );
}
