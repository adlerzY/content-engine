const numberFormat = new Intl.NumberFormat("fa-IR");
const dateTimeFormat = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" });

export function fa(value: number | string | null | undefined): string {
  return numberFormat.format(Number(value || 0));
}

export function dateTime(value: string | null | undefined, empty = "ثبت نشده"): string {
  if (!value) return empty;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "نامشخص" : dateTimeFormat.format(parsed);
}