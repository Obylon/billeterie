import { CanvasTexture, SRGBColorSpace } from "three";
import { CATEGORIES, type Category } from "@/lib/categories";
import { dateParts, formatPrice, formatTime } from "@/lib/format";
import { eventImage } from "@/lib/images";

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
const M = 48;
const INK = "#1a1424";
const PAPER = "#f6efe2";
const CREAM = "#f8f1e4";
const GOLD = "#e8bd74";
const SERIF = '"Fraunces Variable"';
const TEXT = '"Schibsted Grotesk Variable"';

/** Générateur pseudo-aléatoire : un même spectacle garde toujours le même code-barres. */
function seeded(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Coupe le texte en lignes d'au plus `max` pixels avec la police courante. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Réduit le corps jusqu'à ce que le texte tienne sur une ligne. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: (size: number) => string, size: number, max: number) {
  do ctx.font = font(size);
  while (ctx.measureText(text).width > max && --size > 14);
  ctx.fillText(text, x, y);
}

/** Dessine l'image en la recadrant pour couvrir le rectangle, comme object-fit: cover. */
function cover(ctx: CanvasRenderingContext2D, image: HTMLImageElement, w: number, h: number) {
  const scale = Math.max(w / image.width, h / image.height);
  const iw = image.width * scale;
  const ih = image.height * scale;
  ctx.drawImage(image, (w - iw) / 2, (h - ih) * 0.4, iw, ih);
}

export async function loadTicketFonts() {
  await Promise.all([
    document.fonts.load(`400 80px ${SERIF}`),
    document.fonts.load(`italic 400 40px ${SERIF}`),
    document.fonts.load(`600 40px ${TEXT}`),
  ]);
}

const images = new Map<string, Promise<HTMLImageElement | null>>();

/** Charge la photo d'un spectacle une seule fois ; null si elle n'existe pas ou ne se charge pas. */
export function loadTicketImage(slug: string) {
  const src = eventImage(slug);
  if (!src) return Promise.resolve(null);
  let pending = images.get(src);
  if (!pending) {
    pending = new Promise((resolve) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = src;
    });
    images.set(src, pending);
  }
  return pending;
}

export function createTicketTexture(ticket: TicketData, image: HTMLImageElement | null): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const { gel, label } = CATEGORIES[ticket.category];
  const cut = H * PERFORATION;

  // Le papier
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, 22);
  ctx.fill();

  // L'affiche : la photo à fond perdu, assombrie vers le bas pour porter le texte.
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, cut, [22, 22, 0, 0]);
  ctx.clip();
  if (image) cover(ctx, image, W, cut);
  else {
    const fill = ctx.createLinearGradient(0, 0, W, cut);
    fill.addColorStop(0, gel);
    fill.addColorStop(1, INK);
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, cut);
  }
  const shade = ctx.createLinearGradient(0, cut * 0.3, 0, cut);
  shade.addColorStop(0, "rgba(18,14,28,0)");
  shade.addColorStop(0.55, "rgba(18,14,28,0.72)");
  shade.addColorStop(1, "rgba(18,14,28,0.96)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, cut);
  ctx.restore();

  // Catégorie, en haut à gauche
  ctx.font = `600 22px ${TEXT}`;
  ctx.letterSpacing = "4px";
  const tag = label.toUpperCase();
  const tagWidth = ctx.measureText(tag).width + 36;
  ctx.fillStyle = "rgba(18,14,28,0.55)";
  ctx.beginPath();
  ctx.roundRect(M, M, tagWidth, 46, 23);
  ctx.fill();
  ctx.fillStyle = gel;
  ctx.beginPath();
  ctx.arc(M + 22, M + 23, 6, 0, 7);
  ctx.fill();
  ctx.fillStyle = CREAM;
  ctx.textAlign = "left";
  ctx.fillText(tag, M + 36, M + 31);
  ctx.letterSpacing = "0px";

  // Titre, compagnie et salle, posés sur le bas de la photo
  let size = 92;
  let lines: string[];
  do {
    ctx.font = `400 ${size}px ${SERIF}`;
    lines = wrap(ctx, ticket.title, W - 2 * M);
    size -= 4;
  } while (lines.length > 3 && size > 40);
  size += 4;
  ctx.fillStyle = GOLD;
  fitText(ctx, ticket.venue ? `${ticket.venue}, ${ticket.city}` : ticket.performer, M, cut - 46, (s) => `500 ${s}px ${TEXT}`, 26, W - 2 * M);
  ctx.fillStyle = CREAM;
  fitText(ctx, ticket.performer, M, cut - 88, (s) => `italic 400 ${s}px ${SERIF}`, 36, W - 2 * M);
  ctx.font = `400 ${size}px ${SERIF}`;
  let y = cut - 140;
  for (const line of [...lines].reverse()) {
    ctx.fillText(line, M - 3, y);
    y -= size * 0.98;
  }

  // Souche
  ctx.fillStyle = INK;
  if (ticket.date) {
    const { day, month } = dateParts(ticket.date);
    ctx.font = `300 150px ${SERIF}`;
    ctx.fillText(day, M - 6, H - 70);
    const x = M + ctx.measureText(day).width + 18;
    ctx.font = `italic 400 42px ${SERIF}`;
    ctx.fillText(month, x, H - 146);
    ctx.font = `450 30px ${TEXT}`;
    ctx.fillText(formatTime(ticket.date), x, H - 106);
    if (ticket.priceFromCents != null) ctx.fillText(`dès ${formatPrice(ticket.priceFromCents)}`, x, H - 68);
  }
  const rnd = seeded(`${ticket.slug}#`);
  for (let bar = cut + 56; bar < H - 60; ) {
    const thick = 2 + Math.floor(rnd() * 4) * 2;
    ctx.fillRect(W - M - 96, bar, 96, Math.min(thick, H - 60 - bar));
    bar += thick + 3 + Math.floor(rnd() * 3) * 2;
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
    ctx.arc(x, cut, 4.5, 0, 7);
    ctx.fill();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
