"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CanvasTexture, DoubleSide, type Group, MathUtils, MeshStandardMaterial, PlaneGeometry, type Texture,
} from "three";
import { createTicketTexture, loadTicketFonts, loadTicketImage, PERFORATION, type TicketData } from "./ticketTexture";

export const TICKET_W = 1.5;
export const TICKET_H = 3;
const CUT_Y = TICKET_H * (0.5 - PERFORATION);

/** Une bande du billet entre deux fractions de hauteur, dans le repère du billet entier. */
function strip(top: number, bottom: number) {
  const height = (bottom - top) * TICKET_H;
  const geometry = new PlaneGeometry(TICKET_W, height, 24, 12);
  geometry.translate(0, TICKET_H * (0.5 - (top + bottom) / 2), 0);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, position.getY(i) / TICKET_H + 0.5);
  return geometry;
}

/** Papier : enroule le plan autour d'un axe vertical, puis cambre légèrement sa hauteur. */
function paperMaterial() {
  const bend = { value: 0.3 };
  const material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.82, alphaTest: 0.5 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBend = bend;
    shader.vertexShader = `uniform float uBend;\n${shader.vertexShader}`
      .replace("#include <beginnormal_vertex>", `
        float angle = position.x * uBend;
        vec3 objectNormal = normalize(vec3(-sin(angle), -0.07 * position.y, cos(angle)));`)
      .replace("#include <begin_vertex>", `
        vec3 transformed = vec3(sin(angle) / uBend, position.y,
          (1.0 - cos(angle)) / uBend + 0.035 * position.y * position.y);`);
  };
  return { material, bend };
}

let shadow: Texture | undefined;
function shadowTexture() {
  if (shadow) return shadow;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.shadowColor = "#000";
  ctx.shadowBlur = 26;
  ctx.shadowOffsetX = 256;
  ctx.fillRect(-256 + 30, 30, 68, 196);
  return (shadow = new CanvasTexture(canvas));
}

type Props = {
  ticket: TicketData;
  /** Courbure supplémentaire, lue à chaque image (vitesse de la roue, par exemple). */
  flex?: { current: number };
  /** Passe à true pour détacher la souche. */
  torn?: boolean;
  /** Après la déchirure : la souche tombe, ou reste posée à côté du billet. */
  stub?: "falls" | "rests";
  still?: boolean;
  phase?: number;
};

export function Ticket3D({ ticket, flex, torn = false, stub = "falls", still = false, phase = 0 }: Props) {
  const stubRef = useRef<Group>(null);
  const tear = useRef(0);
  const [texture, setTexture] = useState<CanvasTexture | null>(null);
  const body = useMemo(() => strip(0, PERFORATION), []);
  const foot = useMemo(() => strip(PERFORATION, 1), []);
  const { material, bend } = useMemo(paperMaterial, []);

  useEffect(() => {
    let cancelled = false;
    let created: CanvasTexture | undefined;
    Promise.all([loadTicketImage(ticket.slug), loadTicketFonts()]).then(([image]) => {
      if (cancelled) return;
      created = createTicketTexture(ticket, image);
      material.map = created;
      material.needsUpdate = true;
      setTexture(created);
    });
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, [ticket, material]);

  useEffect(() => () => {
    body.dispose();
    foot.dispose();
    material.dispose();
  }, [body, foot, material]);

  useFrame(({ clock }, delta) => {
    const flutter = still ? 0 : Math.sin(clock.elapsedTime * 1.1 + phase * 2.4) * 0.07;
    bend.value = Math.max(0.05, 0.34 + flutter + (flex?.current ?? 0));

    const group = stubRef.current;
    if (!group) return;
    tear.current = still ? Number(torn) : MathUtils.clamp(tear.current + (torn ? delta / 0.75 : -delta * 3), 0, 1);
    const t = tear.current;
    // La fente s'ouvre de gauche à droite : la souche pivote autour du bord droit, puis se libère.
    const rip = MathUtils.smoothstep(t, 0, 0.55);
    const free = MathUtils.smoothstep(t, 0.45, 1);
    if (stub === "falls") {
      group.rotation.set(free * 0.9, 0, rip * 0.42 + free * 0.5);
      group.position.set(TICKET_W / 2 + free * 0.25, CUT_Y - free * free * 3.2, free * 0.6);
    } else {
      group.rotation.set(0, 0, rip * 0.3 - free * 0.12);
      group.position.set(TICKET_W / 2 + free * 0.1, CUT_Y - free * 0.2, free * 0.12);
    }
  });

  if (!texture) return null;
  return (
    <group>
      <mesh position={[0.06, -0.16, -0.3]} renderOrder={-1}>
        <planeGeometry args={[TICKET_W * 1.75, TICKET_H * 1.28]} />
        <meshBasicMaterial map={shadowTexture()} color="#05030a" transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <mesh geometry={body} material={material} />
      <group ref={stubRef} position={[TICKET_W / 2, CUT_Y, 0]}>
        <mesh geometry={foot} material={material} position={[-TICKET_W / 2, -CUT_Y, 0]} />
      </group>
    </group>
  );
}

export function StageLights() {
  return (
    <>
      <ambientLight intensity={1.9} />
      <directionalLight position={[-3, 4, 6]} intensity={1.9} />
    </>
  );
}
