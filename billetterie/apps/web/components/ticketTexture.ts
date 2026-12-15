import { CanvasTexture, SRGBColorSpace } from "three";
import { CATEGORIES, type Category } from "@/lib/categories";
import { dateParts, formatPrice, formatTime } from "@/lib/format";

export type TicketData = {
  slug: string;
  title: string;
  performer: string;
  category: Category;
  date?: string;
  venue?: string;
  city?: string;
  priceFromCents?: number | null;
};

/** Position de la perforation, en fraction de la hauteur depuis le haut du billet. */
export const PERFORATION = 0.79;

const W = 640;
const H = 1280;
const M = 44;
const INK = "#2b0f33";
const DISPLAY = '"Anybody Variable"';
const TEXT = '"Schibsted Grotesk Variable"';

const WIDTHS = [
  "ultra-condensed", "extra-condensed", "condensed", "semi-condensed",
  "normal", "semi-expanded", "expanded", "extra-expanded",
];

/** Générateur pseudo-aléatoire : un même spectacle garde toujours le même visuel. */
function seeded(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Regroupe les petits mots avec le suivant : « La Nuit / des miroirs ». */
function titleLines(title: string) {
  const lines: string[] = [];
  let pending = "";
  for (const word of title.split(/\s+/)) {
    pending = pending ? `${pending} ${word}` : word;
    if (word.length > 3) {
      lines.push(pending);
      pending = "";
    }
  }
  if (pending) {
    if (lines.length) lines[lines.length - 1] += ` ${pending}`;
    else lines.push(pending);
  }
  return lines;
}

/** Compose chaque ligne sur toute la largeur, comme une affiche au plomb, en jouant sur la chasse. */
function drawTitle(ctx: CanvasRenderingContext2D, title: string, bottom: number, maxHeight: number) {
  const lines = titleLines(title);
  const width = W - 2 * M;
  const target = Math.min(150, maxHeight / lines.length / 0.82);
  const set = lines.map((text) => {
    let best = { text, font: "", size: 0, miss: Infinity };
    for (const stretch of WIDTHS) {
      ctx.font = `850 ${stretch} 100px ${DISPLAY}`;
      const size = (width / ctx.measureText(text).width) * 100;
      const miss = Math.abs(Math.log(size / target));
      if (miss < best.miss) best = { text, font: stretch, size: Math.min(size, target * 1.25), miss };
    }
    return best;
  });
  let y = bottom;
  ctx.textAlign = "left";
  for (const line of set.reverse()) {
    ctx.font = `850 ${line.font} ${line.size}px ${DISPLAY}`;
    ctx.fillText(line.text, M - line.size * 0.03, y);
    y -= line.size * 0.84;
  }
  return y;
}

type Art = (ctx: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, paper: string) => void;

const ART: Record<Category, Art> = {
  // Ondes d'un haut-parleur
  CONCERT(ctx, w, h, rnd, paper) {
    const x = w * (0.25 + rnd() * 0.5);
    const y = h * (0.45 + rnd() * 0.3);
    for (let i = 11; i >= 0; i--) {
      ctx.fillStyle = i % 2 ? INK : paper;
      ctx.beginPath();
      ctx.ellipse(x + i * 6 * (rnd() - 0.5), y, 22 + i * 44, 22 + i * (36 + rnd() * 8), 0, 0, 7);
      if (i < 9) ctx.fill();
    }
  },
  // Rideau qui s'ouvre
  THEATRE(ctx, w, h, rnd, paper) {
    const open = 0.16 + rnd() * 0.16;
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(w / 2, h, w * open * 1.1, h * 0.12, 0, 0, 7);
    ctx.fill();
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const top = w / 2 + side * (w / 14) * i;
        const bottom = w / 2 + side * w * (open + ((0.5 - open) / 7) * i);
        const step = (w / 14) * side;
        const foot = ((w * (0.5 - open)) / 7) * side;
        ctx.fillStyle = i % 2 ? INK : CATEGORIES.THEATRE.gel;
        ctx.beginPath();
        ctx.moveTo(top, 0);
        ctx.bezierCurveTo(top, h * 0.5, bottom, h * 0.45, bottom, h);
        ctx.lineTo(bottom + foot + side, h);
        ctx.bezierCurveTo(bottom + foot, h * 0.45, top + step, h * 0.5, top + step + side, 0);
        ctx.fill();
      }
    }
  },
  // Soleil et foule
  FESTIVAL(ctx, w, h, rnd, paper) {
    const x = w * (0.35 + rnd() * 0.3);
    const y = h * 0.68;
    const rays = 14 + Math.floor(rnd() * 8);
    ctx.fillStyle = paper;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, w * 1.3, a, a + Math.PI / rays);
      ctx.fill();
    }
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(x, y, w * 0.22, 0, 7);
    ctx.fill();
    for (let i = -1; i < 13; i++) {
      const r = 26 + rnd() * 16;
      ctx.beginPath();
      ctx.arc(i * 54 + rnd() * 20, h - rnd() * 34, r, 0, 7);
      ctx.fill();
    }
    ctx.fillRect(0, h - 14, w, 14);
  },
  // Éclats de rire
  HUMOUR(ctx, w, h, rnd, paper) {
    const size = w / 3;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 3; col++) {
        const x = (col + 0.5) * size;
        const y = (row + 0.5) * (h / 3.4);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((rnd() - 0.5) * 1.6);
        const dark = (row + col) % 2 === 0;
        ctx.fillStyle = dark ? INK : paper;
        ctx.beginPath();
        ctx.arc(0, -size * 0.12, size * 0.42, 0, Math.PI);
        ctx.fill();
        ctx.fillStyle = dark ? paper : INK;
        ctx.fillRect(-size * 0.3, -size * 0.12, size * 0.6, size * 0.09);
        ctx.restore();
      }
    }
  },
  // Balcons d'une salle à l'italienne
  OPERA(ctx, w, h, rnd, paper) {
    const rows = 4;
    const rowHeight = h / rows;
    for (let row = 0; row < rows; row++) {
      const count = 3 + row;
      const cell = w / count;
      for (let i = 0; i < count; i++) {
        const x = i * cell + cell * 0.14;
        const aw = cell * 0.72;
        const y = row * rowHeight + rowHeight * 0.14;
        ctx.fillStyle = rnd() > 0.3 ? INK : paper;
        ctx.beginPath();
        ctx.moveTo(x, y + rowHeight * 0.66);
        ctx.lineTo(x, y + aw / 2);
        ctx.arc(x + aw / 2, y + aw / 2, aw / 2, Math.PI, 0);
        ctx.lineTo(x + aw, y + rowHeight * 0.66);
        ctx.fill();
      }
      ctx.fillStyle = paper;
      ctx.fillRect(0, (row + 1) * rowHeight - rowHeight * 0.15, w, rowHeight * 0.09);
    }
  },
  // Trajectoires
  DANSE(ctx, w, h, rnd, paper) {
    ctx.lineCap = "round";
    const sway = 0.5 + rnd() * 0.5;
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      ctx.strokeStyle = i % 2 ? paper : INK;
      ctx.lineWidth = 30;
      ctx.beginPath();
      ctx.moveTo(-40, h * (0.1 + t * 1.1));
      ctx.bezierCurveTo(w * 0.35, h * (t * 1.4 - sway), w * 0.5, h * (1.1 + t * 0.4), w + 40, h * (t * 1.1 - 0.35));
      ctx.stroke();
    }
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(w * (0.62 + rnd() * 0.2), h * 0.24, 50, 0, 7);
    ctx.fill();
  },
};

function mix(hex: string, amount: number) {
  const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  const blend = (v: number) => Math.round(255 - (255 - v) * amount);
  return `rgb(${blend(channel(1))},${blend(channel(3))},${blend(channel(5))})`;
}

/** Réduit le corps jusqu'à ce que le texte tienne sur une ligne. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, weight: number, size: number, max: number) {
  do ctx.font = `${weight} ${size}px ${TEXT}`;
  while (ctx.measureText(text).width > max && --size > 14);
  ctx.fillText(text, x, y);
}

export async function loadTicketFonts() {
  await Promise.all([
    document.fonts.load(`850 expanded 40px ${DISPLAY}`),
    document.fonts.load(`600 40px ${TEXT}`),
  ]);
}

export function createTicketTexture(ticket: TicketData): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const { gel, label } = CATEGORIES[ticket.category];
  const paper = mix(gel, 0.1);
  const cut = H * PERFORATION;

  ctx.fillStyle = paper;
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, 18);
  ctx.fill();

  ctx.fillStyle = INK;
  const titleTop = drawTitle(ctx, ticket.title, cut - 150, 330);

  const artBottom = titleTop - 26;
  ctx.save();
  ctx.beginPath();
  ctx.rect(M, M, W - 2 * M, artBottom - M);
  ctx.clip();
  ctx.translate(M, M);
  ctx.fillStyle = gel;
  ctx.fillRect(0, 0, W, H);
  ART[ticket.category](ctx, W - 2 * M, artBottom - M, seeded(ticket.slug), paper);
  ctx.restore();

  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  fitText(ctx, ticket.performer, M, cut - 92, 650, 33, W - 2 * M);
  fitText(ctx, ticket.venue ? `${ticket.venue}, ${ticket.city}` : label, M, cut - 50, 450, 29, W - 2 * M);

  // Souche
  if (ticket.date) {
    const { day, month } = dateParts(ticket.date);
    ctx.font = `850 normal 158px ${DISPLAY}`;
    ctx.fillText(day, M - 6, H - 72);
    const x = M + ctx.measureText(day).width + 14;
    ctx.font = `650 40px ${TEXT}`;
    ctx.fillText(month, x, H - 146);
    ctx.font = `450 32px ${TEXT}`;
    ctx.fillText(formatTime(ticket.date), x, H - 106);
    if (ticket.priceFromCents != null) ctx.fillText(`dès ${formatPrice(ticket.priceFromCents)}`, x, H - 68);
  }
  const rnd = seeded(`${ticket.slug}#`);
  for (let y = cut + 52; y < H - 58; ) {
    const bar = 2 + Math.floor(rnd() * 4) * 2;
    ctx.fillRect(W - M - 104, y, 104, Math.min(bar, H - 58 - y));
    y += bar + 3 + Math.floor(rnd() * 3) * 2;
  }

  // Encoches et perforation : de vrais trous dans la matière.
  ctx.globalCompositeOperation = "destination-out";
  for (const x of [0, W]) {
    ctx.beginPath();
    ctx.arc(x, cut, 24, 0, 7);
    ctx.fill();
  }
  for (let x = 46; x < W - 36; x += 22) {
    ctx.beginPath();
    ctx.arc(x, cut, 5, 0, 7);
    ctx.fill();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
