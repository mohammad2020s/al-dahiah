// Opens «خريطة القصب» from anywhere on the page (the map itself is loaded only when first opened).
export const QASAB_MAP_EVENT = "dahiah:open-qasab-map";
export type QasabMapOpen = { focus?: string; x?: number; y?: number };

export function openQasabMap(detail: QasabMapOpen = {}, from?: { clientX?: number; clientY?: number } | null) {
  const d = { ...detail };
  if (from && typeof from.clientX === "number" && from.clientX > 0) {
    d.x = from.clientX;
    d.y = from.clientY;
  }
  window.dispatchEvent(new CustomEvent<QasabMapOpen>(QASAB_MAP_EVENT, { detail: d }));
}
