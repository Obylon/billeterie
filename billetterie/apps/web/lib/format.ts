const timeZone = "Europe/Paris";
const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone, ...options });

const day = format({ day: "numeric" });
const month = format({ month: "short" });
const weekday = format({ weekday: "long" });
const long = format({ weekday: "long", day: "numeric", month: "long" });
const short = format({ day: "numeric", month: "short" });
const time = format({ hour: "numeric", minute: "2-digit" });

export const dateParts = (iso: string) => {
  const date = new Date(iso);
  return { day: day.format(date), month: month.format(date), weekday: weekday.format(date) };
};

export const formatLongDate = (iso: string) => long.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso)).replace(":", " h ");

export const formatRun = (first: string, last: string, count: number) =>
  count === 1
    ? formatLongDate(first)
    : `${count} dates, du ${short.format(new Date(first))} au ${short.format(new Date(last))}`;

const euros = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  trailingZeroDisplay: "stripIfInteger",
});

export const formatPrice = (cents: number) => euros.format(cents / 100);

export const formatDuration = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${String(rest).padStart(2, "0")}` : `${hours} h`;
};
