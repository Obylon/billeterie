import { Programme } from "@/components/Programme";
import { Stage } from "@/components/Stage";
import { getCategories, getCities, getEvents } from "@/lib/api";
import { isCategory } from "@/lib/categories";
import { PAGE_SIZE } from "@/lib/pagination";

const DAY = 24 * 60 * 60 * 1000;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function Home({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const category = one(params.categorie);
  const days = Number(one(params.periode));
  const size = Number(one(params.n));
  const selected = isCategory(category) ? category : undefined;

  const [featured, page, categories, cities] = await Promise.all([
    getEvents({ featured: "true", size: 10 }),
    getEvents({
      category: selected,
      q: one(params.q)?.slice(0, 100),
      city: one(params.ville)?.slice(0, 100),
      to: days > 0 && days <= 365 ? new Date(Date.now() + days * DAY).toISOString() : undefined,
      size: Number.isInteger(size) && size > 0 ? Math.min(size, 100) : PAGE_SIZE,
    }),
    getCategories(),
    getCities(),
  ]);

  return (
    <>
      {featured.items.length > 0 && <Stage events={featured.items} lit={!selected} />}
      <Programme page={page} categories={categories} cities={cities} selected={selected} />
    </>
  );
}
