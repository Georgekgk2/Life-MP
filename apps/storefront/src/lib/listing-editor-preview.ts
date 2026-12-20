import { formatHryvnia } from "@/formatters";

export function formatListingEditorPrice(
  value: string,
  kind: "base" | "variant",
  free = false,
): string {
  if (!value.trim()) return "Ціну не вказано";

  const amount = Number(value);
  const isValidAmount = Number.isInteger(amount) && amount <= 100_000;
  if (kind === "variant" && free && amount === 0) return "Безкоштовно";
  if (!isValidAmount || amount < 1 || free) {
    return "Ціна потребує виправлення";
  }

  return formatHryvnia(amount);
}

export function formatGroupParticipantCount(
  minimumValue: string,
  maximumValue: string,
): string {
  const readCount = (value: string): number | null => {
    if (!value.trim()) return null;
    const count = Number(value);
    return Number.isInteger(count) && count >= 1 && count <= 200
      ? count
      : Number.NaN;
  };
  const minimum = readCount(minimumValue);
  const maximum = readCount(maximumValue);

  if (
    Number.isNaN(minimum) ||
    Number.isNaN(maximum) ||
    (minimum !== null && maximum !== null && maximum < minimum)
  ) {
    return "";
  }
  if (minimum !== null && maximum !== null) {
    const range =
      minimum === maximum ? String(minimum) : `${minimum}–${maximum}`;
    return `учасників: ${range}`;
  }
  if (minimum !== null) return `учасників: від ${minimum}`;
  return maximum !== null ? `учасників: до ${maximum}` : "";
}
