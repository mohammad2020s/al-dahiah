import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./qasabMap.css";
import "./qasabMapCard.css";
import { Map as MapIcon, Navigation } from "lucide-react";
import { CAT, CURATED, OSM_CREDIT, ROUTER, TOWN, drawRoads, fetchT, fmtDist, fmtMin, loadData, meters, pinHtml, terrainLayer, withOsm, type Cat, type LL, type Place } from "./qasabMapCore";
import { openQasabMap } from "./qasabMapOpen";
import { openNavigation } from "./NavigateSheet";
import { discreetCredits } from "./mapCredits";

// The preview of «خريطة القصب» under a chat answer or in a call (owner, 30 Nov: «اذا طلبت منه يوصلني
// لمكان يطلعلي مثل المعاينة وفيه زر يدخلك الخريطه بنفس الموقع»): the place on the drawn map, the way
// from the visitor when the phone already shares its location, and «افتح الخريطة» / «وصّلني».
export type MapCardTarget = { mapId?: string; name: string; lat: number; lng: number; cat?: Cat };

export default function QasabMapCard({
  target,
  show,
  en = false,
  compact = false,
  onLeave,
}: {
  /** the place asked about; without it the card shows `show` (a category) or every place */
  target?: MapCardTarget | null;
  show?: Cat | "all";
  en?: boolean;
  /** smaller, for the call screen */
  compact?: boolean;
  /** called right before the full map opens (the call ends first) */
  onLeave?: () => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const [info, setInfo] = useState<{ d: number; t: number; car: boolean } | null>(null);
  const [place, setPlace] = useState<Place | null>(() => resolve(target, CURATED));

  useEffect(() => {
    if (!elRef.current) return;
    const night = !!elRef.current.closest(".night");
    const map = L.map(elRef.current, {
      zoomControl: false,
      attributionControl: true,
      dragging: !L.Browser.mobile,
      touchZoom: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      zoomSnap: 0.25,
    });
    map.attributionControl.setPrefix(false).addAttribution(OSM_CREDIT);
    discreetCredits(map, 4000);
    const tp = map.createPane("qm-terrain");
    tp.style.zIndex = "320";
    tp.style.pointerEvents = "none";
    map.createPane("qm-roads").style.zIndex = "360";
    map.createPane("qm-route").style.zIndex = "420";
    const first = resolve(target, CURATED);
    if (first) map.setView([first.lat, first.lng], 15);
    else map.fitBounds(TOWN, { padding: [10, 10] });
    terrainLayer(night).addTo(map);
    let alive = true;
    const pins = L.layerGroup().addTo(map);
    const routeR = L.svg({ pane: "qm-route" });

    const showPins = (places: Place[], focus: Place | null) => {
      pins.clearLayers();
      const list = focus ? [focus, ...places.filter((p) => p.id !== focus.id && meters(p, focus) < 1500 && (p.featured || p.cat === focus.cat)).slice(0, 6)] : places.filter((p) => show === "all" || !show || p.cat === show);
      list.forEach((p, i) => {
        const m = L.marker([p.lat, p.lng], {
          icon: L.divIcon({ className: "qm-pin-icon", html: pinHtml(p, en, i * 60), iconSize: [0, 0], iconAnchor: [0, 0] }),
          interactive: false,
          zIndexOffset: p === focus ? 1000 : 0,
        }).addTo(pins);
        if (p === focus) requestAnimationFrame(() => m.getElement()?.firstElementChild?.classList.add("qm-sel", "qm-lbl"));
      });
      if (!focus && list.length > 1) map.fitBounds(L.latLngBounds(list.map((p) => L.latLng(p.lat, p.lng))), { padding: [30, 40], maxZoom: 16 });
    };
    showPins(CURATED, first);

    (async () => {
      const data = await loadData();
      if (!alive) return;
      if (data) {
        const roads = drawRoads(map, data, night);
        map.on("zoomend", roads.restyle);
        const all = withOsm(data.pois);
        const p = resolve(target, all);
        setPlace(p);
        showPins(all, p);
        if (p && !first) map.setView([p.lat, p.lng], 15);
      } else {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "qm-tiles" }).addTo(map);
      }
      // The way there, only when the phone already shares its location (no prompt from a chat answer)
      const p = resolve(target, data ? withOsm(data.pois) : CURATED);
      if (!p || !navigator.geolocation) return;
      let granted = false;
      try {
        granted = (await navigator.permissions?.query({ name: "geolocation" as PermissionName }))?.state === "granted";
      } catch {
        /* older browsers */
      }
      if (!granted) return;
      navigator.geolocation.getCurrentPosition(
        async (g) => {
          if (!alive) return;
          const me = { lat: g.coords.latitude, lng: g.coords.longitude };
          const far = meters(me, p);
          if (far > 30000 || far < 30) return;
          const car = far > 1300;
          let line: LL[] = [[me.lat, me.lng], [p.lat, p.lng]];
          let d = far, t = far / (car ? 8 : 1.3);
          try {
            const r = await fetchT(`${ROUTER(car ? "car" : "foot")}/${me.lng},${me.lat};${p.lng},${p.lat}?overview=full&geometries=geojson`, {}, 12000);
            const rt = (await r.json())?.routes?.[0];
            if (rt) {
              line = rt.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as LL);
              d = rt.distance;
              t = rt.duration;
            }
          } catch {
            /* the straight line stays */
          }
          if (!alive) return;
          const base = { renderer: routeR, lineCap: "round" as const, lineJoin: "round" as const, interactive: false };
          L.polyline(line, { ...base, color: "#6e2f1a", weight: 8, opacity: 0.9 }).addTo(map);
          L.polyline(line, { ...base, color: "#e0773f", weight: 4.5 }).addTo(map);
          L.polyline(line, { ...base, color: "#fff7ec", weight: 2, dashArray: "1 11", className: "qm-route-flow" }).addTo(map);
          L.marker([me.lat, me.lng], {
            icon: L.divIcon({ className: "qm-me-icon", html: '<div class="qm-me"><div class="qm-me-pulse"></div><div class="qm-me-dot"></div></div>', iconSize: [0, 0] }),
            interactive: false,
          }).addTo(map);
          map.flyToBounds(L.latLngBounds(line.map((c) => L.latLng(c[0], c[1]))), { padding: [28, 28], maxZoom: 16, duration: 1 });
          setInfo({ d, t, car });
        },
        () => {},
        { enableHighAccuracy: false, maximumAge: 120000, timeout: 8000 },
      );
    })();
    return () => {
      alive = false;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (go: boolean, e?: React.MouseEvent) => {
    onLeave?.();
    // A spot that isn't one of the map's places: the step-by-step directions take it
    if (place?.id === "here") return go ? openNavigation({ lat: place.lat, lng: place.lng, name: place.name }) : openQasabMap({}, e);
    openQasabMap(place ? { focus: place.id, go } : {}, e);
  };
  const c = place ? CAT[place.cat] : null;
  const title = place ? (en ? place.nameEn : place.name) : en ? "Al-Qasab map" : "خريطة القصب";
  const style = useMemo(() => ({ "--c": c?.color || "#a5492a" }) as React.CSSProperties, [c]);

  return (
    <div className={`qmc${compact ? " qmc-compact" : ""}`} style={style} dir={en ? "ltr" : "rtl"}>
      <button type="button" className="qmc-mapbtn" onClick={(e) => open(false, e)} aria-label={en ? "Open the map" : "افتح الخريطة"}>
        <div ref={elRef} className="qmc-map" />
        <span className="qmc-badge">
          <MapIcon className="qmc-i" />
          {en ? "Al-Qasab map" : "خريطة القصب"}
        </span>
        {info && (
          <span className="qmc-eta">
            {fmtDist(info.d, en)} · {fmtMin(info.t, en)} {en ? (info.car ? "by car" : "walk") : info.car ? "بالسيارة" : "مشي"}
          </span>
        )}
      </button>
      <div className="qmc-bar">
        <div className="qmc-title">
          <b>{title}</b>
          {c && <span>{en ? c.oneEn : c.one}</span>}
        </div>
        <button type="button" className="qmc-btn" onClick={(e) => open(false, e)}>
          <MapIcon className="qmc-i" />
          {en ? "Open map" : "افتح الخريطة"}
        </button>
        {place && (
          <button type="button" className="qmc-btn qmc-go" onClick={(e) => open(true, e)}>
            <Navigation className="qmc-i" />
            {en ? "Take me there" : "وصّلني"}
          </button>
        )}
      </div>
    </div>
  );
}

/** The map's place for a target: by its id, else the nearest one within 150 m, else a pin of its own */
function resolve(t: MapCardTarget | null | undefined, places: Place[]): Place | null {
  if (!t) return null;
  const byId = t.mapId ? places.find((p) => p.id === t.mapId) : null;
  if (byId) return byId;
  let best: Place | null = null, bd = 150;
  for (const p of places) {
    const d = meters(p, t);
    if (d < bd) ((bd = d), (best = p));
  }
  return best || { id: t.mapId || "here", cat: t.cat || "sight", name: t.name, nameEn: t.name, lat: t.lat, lng: t.lng };
}
