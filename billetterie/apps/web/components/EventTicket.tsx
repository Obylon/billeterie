"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import { type ReactNode, useEffect, useRef } from "react";
import { type Group, MathUtils } from "three";
import { lightStage } from "@/lib/categories";
import { SceneBoundary } from "./SceneBoundary";
import { StageLights, Ticket3D } from "./Ticket3D";
import type { TicketData } from "./ticketTexture";
import { useOnScreen } from "./useOnScreen";

function Tilt({ children, still }: { children: ReactNode; still: boolean }) {
  const group = useRef<Group>(null);
  useFrame(({ pointer }, delta) => {
    if (!group.current || still) return;
    const { rotation, position } = group.current;
    rotation.x = MathUtils.damp(rotation.x, -pointer.y * 0.25, 4, delta);
    rotation.y = MathUtils.damp(rotation.y, pointer.x * 0.45 - 0.12, 4, delta);
    position.y = MathUtils.damp(position.y, 0.1, 4, delta);
  });
  return (
    <group ref={group} position={[0, still ? 0.1 : -0.9, 0]} rotation={[0, still ? -0.12 : 1, 0.04]}>
      {children}
    </group>
  );
}

function Scene({ ticket }: { ticket: TicketData }) {
  const container = useRef<HTMLDivElement>(null);
  const visible = useOnScreen(container);
  const still = useReducedMotion() ?? false;
  useEffect(() => lightStage(ticket.category), [ticket.category]);
  return (
    <div ref={container} className="detail-scene" aria-hidden="true">
      <SceneBoundary>
        <Canvas flat dpr={[1, 2]} camera={{ position: [0, 0, 6], fov: 36 }} frameloop={visible ? "always" : "never"}>
          <StageLights />
          <Tilt still={still}>
            <Ticket3D ticket={ticket} torn stub="rests" still={still} />
          </Tilt>
        </Canvas>
      </SceneBoundary>
    </div>
  );
}

export const EventTicket = dynamic(() => Promise.resolve(Scene), {
  ssr: false,
  loading: () => <div className="detail-scene" />,
});
