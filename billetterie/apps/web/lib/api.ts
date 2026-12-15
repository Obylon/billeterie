import "server-only";
import type { Category } from "./categories";

// Adresse de l'API gateway, lue au démarrage : la même image sert dans tous les environnements.
const API_URL = process.env.API_URL ?? "http://localhost:8080";

export type EventSummary = {
  id: string;
  slug: string;
  title: string;
  performer: string;
  category: Category;
  featured: boolean;
  nextDate: string;
  lastDate: string;
  performanceCount: number;
  venue: string;
  city: string;
  priceFromCents: number | null;
};

export type EventPage = { items: EventSummary[]; page: number; size: number; total: number };

export type Performance = {
  id: string;
  startsAt: string;
  venue: { name: string; address: string; city: string };
  prices: { name: string; amountCents: number }[];
};

export type EventDetail = {
  id: string;
  slug: string;
  title: string;
  performer: string;
  category: Category;
  description: string;
  durationMinutes: number;
  performances: Performance[];
};

export type CategoryCount = { category: Category; events: number };

async function get(path: string): Promise<Response> {
  return fetch(`${API_URL}/api/catalog${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
}

async function json<T>(path: string): Promise<T> {
  const response = await get(path);
  if (!response.ok) throw new Error(`Catalogue : ${response.status} sur ${path}`);
  return response.json();
}

export function getEvents(params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return json<EventPage>(`/events?${query}`);
}

export async function getEvent(slug: string): Promise<EventDetail | null> {
  const path = `/events/${encodeURIComponent(slug)}`;
  const response = await get(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Catalogue : ${response.status} sur ${path}`);
  return response.json();
}

export const getCategories = () => json<CategoryCount[]>("/categories");
export const getCities = () => json<string[]>("/cities");
