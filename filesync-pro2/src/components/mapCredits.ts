// Map credits, as small as the licences allow (owner, 30 Nov: «شيل نص OpenStreetMap»). OpenStreetMap's
// data (ODbL) and the imagery must be credited, but the OSM Foundation's guidelines let the credit fold
// away after the map has shown it for a few seconds (or once the visitor moves the map), as long as it
// can still be opened: so it shows briefly, then becomes a small «i» in the corner that opens it again.
import L from "leaflet";
import "./mapCredits.css";

export function discreetCredits(map: L.Map, ms = 5000) {
  const el = map.attributionControl?.getContainer();
  if (!el) return;
  el.classList.add("dh-credits");
  let timer = 0;
  const fold = () => {
    el.classList.add("dh-folded");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", "مصادر الخريطة");
  };
  const open = () => {
    el.classList.remove("dh-folded");
    el.removeAttribute("role");
    window.clearTimeout(timer);
    timer = window.setTimeout(fold, ms * 2);
  };
  timer = window.setTimeout(fold, ms);
  // the visitor's own touch (not the map flying in by itself) folds it sooner
  const touched = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fold, 600);
  };
  map.getContainer().addEventListener("pointerdown", touched, { once: true, passive: true });
  map.getContainer().addEventListener("wheel", touched, { once: true, passive: true });
  el.addEventListener("click", (e) => {
    if (!el.classList.contains("dh-folded")) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  });
}
