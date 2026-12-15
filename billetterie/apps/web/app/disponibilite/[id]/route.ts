import { getAvailability } from "@/lib/booking";

// Places restantes d'une représentation, lues par le navigateur toutes les quelques secondes.
export async function GET(_: Request, { params }: RouteContext<"/disponibilite/[id]">) {
  const result = await getAvailability((await params).id);
  if (!result.ok) return Response.json({ detail: result.message }, { status: result.status >= 500 ? 503 : result.status });
  const { remaining, held, capacity } = result.value;
  return Response.json({ remaining, held, capacity }, { headers: { "Cache-Control": "no-store" } });
}
