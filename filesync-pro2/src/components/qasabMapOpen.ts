// Opens «خريطة القصب» from anywhere on the page (the map itself is loaded only when first opened).
import { unlockNavAudio } from "./qasabNav";

export const QASAB_MAP_EVENT = "dahiah:open-qasab-map";
/** focus: a place's id; go: start the way there at once (from «وصّلني» in the chat or the call) */
export type QasabMapOpen = { focus?: string; go?: boolean; x?: number; y?: number };

export function openQasabMap(detail: QasabMapOpen = {}, from?: { clientX?: number; clientY?: number } | null) {
  const d = { ...detail };
  unlockNavAudio(); // the Dahiah's voice may guide the way: let the page play sound from this tap
  if (from && typeof from.clientX === "number" && from.clientX > 0) {
    d.x = from.clientX;
    d.y = from.clientY;
  }
  window.dispatchEvent(new CustomEvent<QasabMapOpen>(QASAB_MAP_EVENT, { detail: d }));
}
