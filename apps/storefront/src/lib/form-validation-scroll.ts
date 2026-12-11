export const VALIDATION_SUMMARY_MESSAGE =
  "Перевірте виділені поля вище — деякі дані заповнено некоректно.";

export function focusFirstInvalidField(
  form: HTMLFormElement,
  errors: Record<string, string | undefined>,
  fieldOrder: readonly { field: string; id: string }[],
): void {
  const entry = fieldOrder.find(({ field }) => errors[field]);
  if (!entry) return;

  const control =
    (typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? form.querySelector<HTMLElement>(`#${CSS.escape(entry.id)}`)
      : null) ?? document.getElementById(entry.id);
  if (!control) return;

  if (typeof control.scrollIntoView === "function") {
    control.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  try {
    control.focus({ preventScroll: true });
  } catch {
    control.focus();
  }
}
