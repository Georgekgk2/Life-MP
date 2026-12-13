const KEY_PREFIX = "life:artisan:v1:ai-assistance-hidden:";

function storageKey(vendorId: string) {
  return `${KEY_PREFIX}${encodeURIComponent(vendorId)}`;
}

/** Stores an artisan's local browser preference, isolated per vendor account. */
export function loadArtisanAiHidden(vendorId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(storageKey(vendorId)) === "true";
  } catch {
    return false;
  }
}

export function saveArtisanAiHidden(
  vendorId: string,
  hidden: boolean,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (hidden) window.localStorage.setItem(storageKey(vendorId), "true");
    else window.localStorage.removeItem(storageKey(vendorId));
    return true;
  } catch {
    return false;
  }
}
