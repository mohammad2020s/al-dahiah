import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./qasabMap.css";
import {
  ArrowUp, ArrowUpLeft, ArrowUpRight, Camera, Car, CornerUpLeft, CornerUpRight, Footprints, LocateFixed, MessageCircle, Minus, Mountain,
  Navigation, Phone, Plus, RotateCw, Star, Volume2, VolumeX, X,
} from "lucide-react";
import type { Language } from "../i18n";
import {
  CAT, CATS, CURATED, ICON, OSM_CREDIT, RATED_KEY, ROUTER, TOWN, CENTER, bearing, bestRun, distToSeg, projectOnSeg, edgeW, esc, fetchT, fmtDist, fmtMin,
  loadData, meters, num, pinHtml, readRated, roadW, terrainLayer, withOsm, xy,
  drawRoads, type Cat, type LL, type MapData, type Mode, type Place,
} from "./qasabMapCore";
import { openNavigation } from "./NavigateSheet";
import { discreetCredits } from "./mapCredits";
import { LINES, NavVoice, announceAt, cumulative, parseSteps, phrase, spokenDistance, type NavStep } from "./qasabNav";

// «خريطة القصب» (owner, 29 Nov): the guide's own drawn map of Al-Qasab. Roads, their names, the salt
// pans and every fuel station, café and restaurant come from OpenStreetMap (credited on the map); the
// guide's own places (the two salt pans, the village cafés, the landmarks) carry their photos. Tap a
// place for its photos and its rating by Dahiah visitors, «وصّلني» draws the way there from the
// visitor's blue arrow, and on arrival a star rating pops up. Google Maps itself can't be copied.

type Pos = { lat: number; lng: number; acc: number; speed: number | null; heading: number | null };
type RouteState = {
  place: Place;
  mode: Mode;
  line: LL[];
  cum: number[];
  steps: NavStep[];
  dist: number;
  dur: number;
  approx?: boolean;
  left: number;
  eta: number;
  /** the next manoeuvre and how far along the road it is */
  next?: { i: number; d: number };
  at: number;
};

// ═══════════════════════════════════════════════════════════════════════
export default function QasabMap({
  language = "ar",
  focus,
  go,
  origin,
  onClose,
  onAsk,
}: {
  language?: Language;
  focus?: string;
  /** start the way to `focus` at once */
  go?: boolean;
  origin?: { x: number; y: number } | null;
  onClose: () => void;
  onAsk?: (q: string) => void;
}) {
  const en = language === "en";
  const rootRef = useRef<HTMLDivElement | null>(null);
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const L_ = useRef<{
    edges: [L.Polyline, number][];
    fills: [L.Polyline, number][];
    labels: Label[];
    groups: Partial<Record<Cat, L.LayerGroup>>;
    markers: Map<string, L.Marker>;
    me?: L.Marker;
    acc?: L.Circle;
    route: L.Layer[];
    area?: L.Renderer;
    routeR?: L.Renderer;
  }>({ edges: [], fills: [], labels: [], groups: {}, markers: new Map(), route: [] });

  const [status, setStatus] = useState<"loading" | "drawn" | "tiles">("loading");
  const [places, setPlaces] = useState<Place[]>(CURATED);
  const [ready, setReady] = useState(false); // pins are on the map
  const [filter, setFilter] = useState<"all" | Cat>("all");
  const [sel, setSel] = useState<Place | null>(null);
  const [sheetOut, setSheetOut] = useState(false);
  const [ratings, setRatings] = useState<Record<string, [number, number]>>({});
  const [pos, setPos] = useState<Pos | null>(null);
  const [locIssue, setLocIssue] = useState<null | "device-off" | "site-denied" | "unavailable" | "unsupported">(null);
  const [showLocNote, setShowLocNote] = useState(false);
  const [route, setRoute] = useState<RouteState | null>(null);
  const [routing, setRouting] = useState(false);
  const [follow, setFollow] = useState(false);
  const [arrived, setArrived] = useState<Place | null>(null);
  const [toast, setToast] = useState<{ t: string; k: number } | null>(null);
  const [closing, setClosing] = useState(false);

  const posRef = useRef<Pos | null>(null);
  const routeRef = useRef<RouteState | null>(null);
  const pendingRef = useRef<Place | null>(null);
  const followRef = useRef(false);
  const selRef = useRef<Place | null>(null);
  const compassRef = useRef<number | null>(null);
  const rotRef = useRef(0);
  const lastFetchRef = useRef(0);
  const meAnimRef = useRef(0);
  const dragAtRef = useRef(0);
  const focusedRef = useRef(false);
  const terrainRef = useRef<L.GridLayer | null>(null);
  const terrainOnRef = useRef(true);
  const voiceRef = useRef<NavVoice | null>(null);
  voiceRef.current ||= new NavVoice(en);
  const spokenRef = useRef<Set<string>>(new Set());
  const userIdxRef = useRef(0);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem("dahiah:map-muted") === "1";
    } catch {
      return false;
    }
  });
  voiceRef.current.muted = muted;
  const [terrainOn, setTerrainOn] = useState(() => {
    try {
      return localStorage.getItem("dahiah:map-terrain") !== "0";
    } catch {
      return true;
    }
  });
  terrainOnRef.current = terrainOn;
  // «قمر صناعي»: the real ground (mountains, farms, buildings) under the roads and the pins
  const [satOn, setSatOn] = useState(() => {
    try {
      return localStorage.getItem("dahiah:map-sat") === "1";
    } catch {
      return false;
    }
  });
  const satRef = useRef<L.TileLayer | null>(null);
  const satCfgRef = useRef<{ url: string; attribution: string; maxNativeZoom: number; sharp: boolean } | null>(null);
  const [satReady, setSatReady] = useState(0);
  useEffect(() => {
    let alive = true;
    const fallback = {
      url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
      attribution: 'Sentinel-2 cloudless – <a href="https://s2maps.eu" target="_blank" rel="noreferrer">s2maps.eu</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017)',
      maxNativeZoom: 15,
      sharp: false,
    };
    fetch("/api/map-config")
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (!alive) return;
        satCfgRef.current = c?.satellite?.url ? c.satellite : fallback;
        setSatReady((n) => n + 1);
      })
      .catch(() => {
        if (!alive) return;
        satCfgRef.current = fallback;
        setSatReady((n) => n + 1);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    const map = mapRef.current, cfg = satCfgRef.current;
    if (!map || !cfg) return;
    if (satOn) {
      satRef.current ||= L.tileLayer(cfg.url, { pane: "qm-sat", maxZoom: 19, maxNativeZoom: cfg.maxNativeZoom, attribution: cfg.attribution, className: "qm-sat-tiles" });
      if (!map.hasLayer(satRef.current)) satRef.current.addTo(map);
      if (terrainRef.current && map.hasLayer(terrainRef.current)) terrainRef.current.remove();
    } else {
      if (satRef.current && map.hasLayer(satRef.current)) satRef.current.remove();
      if (terrainOn && terrainRef.current && !map.hasLayer(terrainRef.current)) terrainRef.current.addTo(map);
    }
    rootRef.current?.classList.toggle("qm-sat-on", satOn);
    // roads see-through over the photo (hybrid), solid on the drawn map
    for (const [pl] of L_.current.fills) pl.setStyle({ opacity: satOn ? 0.55 : 1 });
    for (const [pl] of L_.current.edges) pl.setStyle({ opacity: satOn ? 0.35 : 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satOn, satReady, status]);
  useEffect(() => {
    const map = mapRef.current, t = terrainRef.current;
    if (!map || !t) return;
    if (terrainOn && !satOn && !map.hasLayer(t)) t.addTo(map);
    if (!terrainOn && map.hasLayer(t)) t.remove();
  }, [terrainOn]);
  const placesRef = useRef<Map<string, Place>>(new Map());
  const filterRef = useRef<"all" | Cat>("all");
  routeRef.current = route;
  followRef.current = follow;
  selRef.current = sel;
  filterRef.current = filter;
  const placesSeen = useRef<Place[] | null>(null);
  if (placesSeen.current !== places) {
    placesSeen.current = places;
    placesRef.current = new Map(places.map((p) => [p.id, p]));
  }

  const say = useCallback((t: string) => setToast({ t, k: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2900);
    return () => clearTimeout(id);
  }, [toast]);

  // ── close (also by the phone's back button) ──
  // (the page re-renders often: keep the latest onClose without re-running the effects below)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const finish = useCallback(() => {
    setClosing(true);
    setTimeout(() => onCloseRef.current(), 340);
  }, []);
  useEffect(() => {
    try {
      history.pushState({ ...(history.state || {}), qasabMap: true }, "");
    } catch {
      /* ignore */
    }
    const onPop = () => finish();
    window.addEventListener("popstate", onPop);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      document.body.style.overflow = prevOverflow;
    };
  }, [finish]);
  const requestClose = useCallback(() => {
    if (history.state?.qasabMap) history.back();
    else finish();
  }, [finish]);

  // ── the map ──
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const night = !!rootRef.current?.closest(".night");
    const map = L.map(elRef.current, {
      zoomControl: false,
      attributionControl: true,
      minZoom: 11,
      maxZoom: 19,
      zoomSnap: 0.25,
      zoomDelta: 0.75,
      wheelPxPerZoomLevel: 90,
      center: CENTER,
      zoom: 12.25,
      fadeAnimation: true,
    });
    map.attributionControl.setPrefix(false).addAttribution(OSM_CREDIT);
    discreetCredits(map);
    map.createPane("qm-area").style.zIndex = "330";
    map.createPane("qm-roads").style.zIndex = "360";
    map.createPane("qm-route").style.zIndex = "420";
    const lp = map.createPane("qm-labels");
    lp.style.zIndex = "450";
    lp.style.pointerEvents = "none";
    mapRef.current = map;
    const layers = L_.current;
    map.createPane("qm-sat").style.zIndex = "300";
    const tp = map.createPane("qm-terrain");
    tp.style.zIndex = "320";
    tp.style.pointerEvents = "none";
    terrainRef.current = terrainLayer(night);
    let satSaved = false;
    try {
      satSaved = localStorage.getItem("dahiah:map-sat") === "1";
    } catch {
      /* private mode */
    }
    if (terrainOnRef.current && !satSaved) terrainRef.current.addTo(map);
    layers.area = L.svg({ pane: "qm-area" });
    layers.routeR = L.svg({ pane: "qm-route", padding: 0.6 });
    map.on("dragstart", () => {
      dragAtRef.current = Date.now();
      setFollow(false);
    });
    map.on("click", () => {
      if (selRef.current) closeSheet();
    });
    let alive = true;

    // Fly in over the town (the pins drop when it lands) while the roads load
    map.flyToBounds(TOWN, { paddingTopLeft: [20, 120], paddingBottomRight: [20, 40], duration: 1.6, easeLinearity: 0.2 });
    let landed = false;
    const land = () => {
      if (landed || !alive) return;
      landed = true;
      setReady(true);
    };
    map.once("moveend", land);
    setTimeout(land, 2000);
    (async () => {
      const data = await loadData();
      if (!alive) return;
      if (data) {
        drawVector(map, data, night);
        setPlaces((prev) => {
          const fams = prev.filter((p) => p.family);
          return [...withOsm(data.pois).filter((p) => !shadowed(p, fams)), ...fams];
        });
        setStatus("drawn");
      } else {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "qm-tiles" }).addTo(map);
        setStatus("tiles");
      }
      addSaltHalos(map, data);
    })();

    // The productive families the owner shows on the map (from /usar)
    fetch("/api/families-public")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const fams: Place[] = (d?.families || []).map(familyPlace);
        // a rest house that registered itself (with its photos and number) replaces the guide's own pin of it
        if (alive && fams.length)
          setPlaces((prev) => [
            ...prev.filter((p) => !p.family && !shadowed(p, fams)),
            ...fams,
          ]);
      })
      .catch(() => {});

    // Ratings by Dahiah visitors
    fetch("/api/place-ratings")
      .then((r) => (r.ok ? r.json() : {}))
      .then((r) => alive && setRatings(r || {}))
      .catch(() => {});

    const onZoom = () => restyle();
    map.on("zoomend", onZoom);
    return () => {
      alive = false;
      cancelAnimationFrame(meAnimRef.current);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function drawVector(map: L.Map, data: MapData, night: boolean) {
    const layers = L_.current;
    const roads = drawRoads(map, data, night);
    layers.edges = roads.edges;
    layers.fills = roads.fills;
    for (const ring of data.water) L.polygon(ring, { renderer: layers.area, className: "qm-water-area", interactive: false }).addTo(map);
    for (const ring of data.salt) L.polygon(ring, { renderer: layers.area, className: "qm-salt-area", interactive: false }).addTo(map);

    // Road names: one per name, on its longest straight stretch
    const byName = new Map<string, { k: number; lines: LL[][] }>();
    for (const r of data.roads) {
      if (!r.n) continue;
      const e = byName.get(r.n) || { k: r.k, lines: [] };
      e.k = Math.min(e.k, r.k);
      e.lines.push(r.c);
      byName.set(r.n, e);
    }
    for (const [name, e] of byName) {
      const run = bestRun(e.lines);
      if (!run || run.len < 70) continue;
      const at: LL = [(run.a[0] + run.b[0]) / 2, (run.a[1] + run.b[1]) / 2];
      let deg = bearing(run.a, run.b) - 90; // text runs along the road
      if (deg > 90) deg -= 180;
      if (deg <= -90) deg += 180;
      const w = name.length * (e.k === 0 ? 6.6 : 6) + 10;
      const m = L.marker(at, {
        pane: "qm-labels",
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: `qm-road-label${e.k === 0 ? " qm-main" : ""}`,
          html: `<span style="transform:translate(-50%,-50%) rotate(${deg.toFixed(1)}deg)">${esc(name)}</span>`,
          iconSize: [0, 0],
        }),
      });
      layers.labels.push({ name, k: e.k, at, a: run.a, b: run.b, deg, w, m });
    }
    layers.labels.sort((a, b) => a.k - b.k || b.w - a.w);
    placeLabels();
  }

  // Salt pans OpenStreetMap hasn't drawn get a soft salt halo, so they still read as salt
  function addSaltHalos(map: L.Map, data: MapData | null) {
    for (const p of CURATED.filter((c) => c.cat === "salt")) {
      const drawn = data?.salt.some((ring) => ring.some((v) => meters({ lat: v[0], lng: v[1] }, p) < 900));
      if (drawn) continue;
      L.circle([p.lat, p.lng], { radius: p.id === "salt_flat" ? 420 : 170, renderer: L_.current.area, className: "qm-salt-halo", interactive: false }).addTo(map);
    }
  }

  function placeLabels() {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    const minZ = [13.5, 14.75, 15.75];
    const shown: L.Point[][] = [];
    for (const l of L_.current.labels) {
      let show = z >= minZ[l.k];
      let pts: L.Point[] = [];
      if (show) {
        const pa = map.latLngToLayerPoint(l.a), pb = map.latLngToLayerPoint(l.b);
        if (pa.distanceTo(pb) < l.w * 1.1) show = false;
        else {
          const c = map.latLngToLayerPoint(l.at);
          const rad = (l.deg * Math.PI) / 180;
          const ux = Math.cos(rad), uy = Math.sin(rad);
          pts = [-0.4, -0.2, 0, 0.2, 0.4].map((f) => L.point(c.x + ux * l.w * f, c.y + uy * l.w * f));
          show = !shown.some((o) => o.some((q) => pts.some((p) => p.distanceTo(q) < 16)));
        }
      }
      if (show) {
        shown.push(pts);
        if (!map.hasLayer(l.m)) l.m.addTo(map);
      } else if (map.hasLayer(l.m)) l.m.remove();
    }
  }

  function restyle() {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    for (const [pl, k] of L_.current.edges) pl.setStyle({ weight: edgeW(k, z) });
    for (const [pl, k] of L_.current.fills) pl.setStyle({ weight: roadW(k, z) });
    placeLabels();
    declutter();
  }

  // ── pins ──
  const pinEl = (id: string) => L_.current.markers.get(id)?.getElement()?.firstElementChild as HTMLElement | null | undefined;
  function declutter() {
    const map = mapRef.current;
    if (!map) return;
    const z = map.getZoom();
    const selId = selRef.current?.id;
    const list = [...L_.current.markers.entries()]
      .filter(([, m]) => map.hasLayer(m))
      .map(([id, m]) => ({ id, m, p: placesRef.current.get(id) }))
      .filter((x): x is { id: string; m: L.Marker; p: Place } => !!x.p)
      .sort((a, b) => Number(b.id === selId) - Number(a.id === selId) || Number(!!b.p.featured) - Number(!!a.p.featured) || Number(!b.p.osm) - Number(!a.p.osm));
    // Pins that would cover each other: the less important one shrinks to a dot
    const kept: { pt: L.Point; id: string; top: number }[] = [];
    const items: { id: string; el: HTMLElement; pt: L.Point; p: Place; mini: boolean }[] = [];
    for (const { id, m, p } of list) {
      const el = m.getElement()?.firstElementChild as HTMLElement | undefined;
      if (!el) continue;
      const pt = map.latLngToLayerPoint(m.getLatLng());
      const crowded = kept.some(({ pt: q }) => Math.abs(q.x - pt.x) < 32 && Math.abs(q.y - pt.y) < 40);
      const mini = crowded && id !== selId;
      el.classList.toggle("qm-mini", mini);
      if (!mini) kept.push({ pt, id, top: p.featured ? 58 : 46 });
      items.push({ id, el, pt, p, mini });
    }
    // Names under the pins, where they don't run into another pin or name
    const labelled: L.Point[] = [];
    for (const { id, el, pt, p, mini } of items) {
      const want = !mini && (id === selId || (p.featured ? z >= 12.5 : z >= 16.25) || (filterRef.current !== "all" && z >= 13.5));
      const half = Math.min(80, (en ? p.nameEn : p.name).length * 3.6 + 10);
      const lbl =
        want &&
        !labelled.some((q) => Math.abs(q.x - pt.x) < half + 50 && Math.abs(q.y - pt.y) < 26) &&
        !kept.some(({ pt: q, id: o, top }) => o !== id && Math.abs(q.x - pt.x) < half + 18 && q.y - top < pt.y + 28 && q.y - 6 > pt.y + 2);
      el.classList.toggle("qm-lbl", lbl);
      if (lbl) labelled.push(pt);
    }
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const layers = L_.current;
    // Pins for the places not on the map yet (OpenStreetMap's stations and shops arrive with the roads)
    let added = 0;
    for (const p of places) {
      if (layers.markers.has(p.id)) continue;
      const c = CAT[p.cat];
      const html = `<div class="qm-pin${p.featured ? " qm-feat" : ""}" style="--c:${c.color};--d:${Math.min(added++ * 40, 800)}ms"><span class="qm-pin-shadow"></span><span class="qm-pin-head">${ICON[p.cat]}</span><span class="qm-pin-label">${esc(en ? p.nameEn : p.name)}</span></div>`;
      const m = L.marker([p.lat, p.lng], {
        icon: L.divIcon({ className: "qm-pin-icon", html, iconSize: [0, 0], iconAnchor: [0, 0] }),
        title: en ? p.nameEn : p.name,
        alt: en ? p.nameEn : p.name,
        zIndexOffset: p.featured ? 500 : p.osm ? 0 : 200,
        riseOnHover: true,
      });
      m.on("click", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        select(p);
      });
      (layers.groups[p.cat] ||= L.layerGroup()).addLayer(m);
      layers.markers.set(p.id, m);
    }
    applyFilter(filterRef.current, false);
    if (focus && !focusedRef.current) {
      const f = places.find((p) => p.id === focus);
      if (f) {
        focusedRef.current = true;
        setTimeout(() => (go ? void startRoute(f) : select(f)), 500);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, ready]);

  function applyFilter(f: "all" | Cat, fly: boolean) {
    const map = mapRef.current;
    if (!map) return;
    for (const [cat, g] of Object.entries(L_.current.groups)) {
      if (!g) continue;
      const on = f === "all" || f === cat;
      if (on && !map.hasLayer(g)) g.addTo(map);
      if (!on && map.hasLayer(g)) g.remove();
    }
    const sid = selRef.current?.id;
    if (sid) pinEl(sid)?.classList.add("qm-sel");
    requestAnimationFrame(declutter);
    if (!fly) return;
    const pts = places.filter((p) => f === "all" || p.cat === f).map((p) => L.latLng(p.lat, p.lng));
    if (f === "all" || pts.length === 0) map.flyToBounds(TOWN, { paddingTopLeft: [20, 120], paddingBottomRight: [20, 40], duration: 0.9 });
    else if (pts.length === 1) map.flyTo(pts[0], 16, { duration: 0.9 });
    else map.flyToBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 140], paddingBottomRight: [40, 60], maxZoom: 16.5, duration: 0.9 });
  }
  useEffect(() => {
    if (ready) declutter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const pickFilter = (f: "all" | Cat) => {
    setFilter(f);
    if (sel && f !== "all" && sel.cat !== f) closeSheet();
    applyFilter(f, true);
  };

  // ── selecting a place ──
  function flyToPlace(p: Place) {
    const map = mapRef.current;
    if (!map) return;
    const z = Math.max(map.getZoom(), p.radius && p.radius > 150 ? 15 : 16.5);
    const desktop = window.innerWidth >= 1024;
    const pt = map.project([p.lat, p.lng], z);
    const off = desktop ? L.point(en ? -190 : 190, 0) : L.point(0, Math.min(window.innerHeight * 0.24, 230));
    map.flyTo(map.unproject(pt.add(off), z), z, { duration: 0.85 });
  }
  function select(p: Place) {
    const prev = selRef.current;
    if (prev) pinEl(prev.id)?.classList.remove("qm-sel");
    L_.current.markers.get(prev?.id || "")?.setZIndexOffset(prev?.featured ? 500 : 0);
    setSheetOut(false);
    setSel(p);
    selRef.current = p;
    const m = L_.current.markers.get(p.id);
    m?.setZIndexOffset(2000);
    pinEl(p.id)?.classList.add("qm-sel");
    flyToPlace(p);
    requestAnimationFrame(declutter);
  }
  function closeSheet() {
    const p = selRef.current;
    if (!p) return;
    setSheetOut(true);
    setTimeout(() => {
      pinEl(p.id)?.classList.remove("qm-sel");
      L_.current.markers.get(p.id)?.setZIndexOffset(p.featured ? 500 : p.osm ? 0 : 200);
      setSel(null);
      selRef.current = null;
      setSheetOut(false);
      requestAnimationFrame(declutter);
    }, 240);
  }

  // ── the visitor's position ──
  useEffect(() => {
    if (!navigator.geolocation) {
      setLocIssue("unsupported");
      return;
    }
    let id = 0;
    let low = false;
    const onFix = (g: GeolocationPosition) => {
      const c = g.coords;
      const p: Pos = { lat: c.latitude, lng: c.longitude, acc: c.accuracy || 50, speed: c.speed, heading: c.heading };
      posRef.current = p;
      setPos(p);
      setLocIssue(null);
    };
    const onFail = async (err: GeolocationPositionError) => {
      if (err.code === 3 && !low) {
        low = true;
        navigator.geolocation.clearWatch(id);
        id = navigator.geolocation.watchPosition(onFix, onFail, { enableHighAccuracy: false, maximumAge: 60000, timeout: 25000 });
        return;
      }
      let siteAllowed = false;
      try {
        siteAllowed = (await navigator.permissions?.query({ name: "geolocation" as PermissionName }))?.state === "granted";
      } catch {
        /* older browsers */
      }
      setLocIssue(err.code === 1 ? (siteAllowed ? "device-off" : "site-denied") : "unavailable");
    };
    id = navigator.geolocation.watchPosition(onFix, onFail, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Compass: Android gives an absolute orientation, iPhone a compass heading (after permission)
  useEffect(() => {
    let absSeen = false;
    let raf = 0;
    const push = (h: number) => {
      compassRef.current = h;
      if (!raf) raf = requestAnimationFrame(() => ((raf = 0), turnMe()));
    };
    const onAbs = (e: DeviceOrientationEvent) => {
      if (e.alpha == null) return;
      absSeen = true;
      push(360 - e.alpha);
    };
    const onRel = (e: DeviceOrientationEvent) => {
      const w = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof w === "number" && !Number.isNaN(w)) push(w);
      else if (!absSeen && e.absolute && e.alpha != null) push(360 - e.alpha);
    };
    window.addEventListener("deviceorientationabsolute" as "deviceorientation", onAbs, true);
    window.addEventListener("deviceorientation", onRel, true);
    return () => {
      window.removeEventListener("deviceorientationabsolute" as "deviceorientation", onAbs, true);
      window.removeEventListener("deviceorientation", onRel, true);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const askCompass = () => {
    const D = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    try {
      D?.requestPermission?.().catch(() => {});
    } catch {
      /* not iPhone */
    }
  };

  function currentHeading(): number | null {
    const p = posRef.current;
    // 1) moving: the GPS's own direction of travel
    if (p && p.heading != null && !Number.isNaN(p.heading) && (p.speed || 0) > 1.2) return p.heading;
    // 2) guiding: along the road of the route (steadier than a phone's compass in a car)
    const r = routeRef.current;
    if (r && r.line.length > 1) {
      const i = Math.min(userIdxRef.current, r.line.length - 2);
      return bearing(r.line[i], r.line[i + 1]);
    }
    // 3) standing: the compass
    if (compassRef.current != null) return compassRef.current;
    return null;
  }
  function turnMe() {
    const el = L_.current.me?.getElement();
    if (!el) return;
    const root = el.firstElementChild as HTMLElement | null;
    const rot = el.querySelector(".qm-me-rot") as HTMLElement | null;
    let h = currentHeading();
    root?.classList.toggle("qm-me--hd", h != null);
    root?.classList.toggle("qm-me--nav", !!routeRef.current);
    if (h == null || !rot) return;
    const so = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) || 0;
    h = (h + so + 360) % 360;
    const prev = rotRef.current;
    const d = ((h - (((prev % 360) + 360) % 360) + 540) % 360) - 180;
    rotRef.current = prev + d;
    rot.style.transform = `rotate(${rotRef.current}deg)`;
  }

  // Draw / move the blue dot. Between two fixes it glides at the pace the fixes come in (so it moves
  // smoothly instead of jumping), and while guiding it sits on the road of the route, as on Google Maps.
  const lastFixAtRef = useRef(0);
  const drawnAtRef = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pos) return;
    const layers = L_.current;
    const now = performance.now();
    const dt = lastFixAtRef.current ? Math.max(250, Math.min(1600, now - lastFixAtRef.current)) : 600;
    lastFixAtRef.current = now;

    // waiting to start a route?
    if (pendingRef.current) {
      const p = pendingRef.current;
      pendingRef.current = null;
      void startRoute(p);
    }
    const r = routeRef.current;
    const here: LL = [pos.lat, pos.lng];
    let shown: LL = here;
    let routeInfo: { idx: number; at: LL; along: number; off: number } | null = null;
    if (r && r.line.length > 1) {
      // where on the route the visitor is (ties go further along: roads can double back)
      let off = Infinity, idx = 0, tt = 0;
      for (let i = 0; i < r.line.length - 1; i++) {
        const [d, t] = projectOnSeg(here, r.line[i], r.line[i + 1]);
        if (d < off - 0.5 || (Math.abs(d - off) <= 0.5 && i >= userIdxRef.current)) ((off = d), (idx = i), (tt = t));
      }
      const A = r.line[idx], B = r.line[idx + 1];
      const at: LL = [A[0] + (B[0] - A[0]) * tt, A[1] + (B[1] - A[1]) * tt];
      const along = r.cum[idx] + (r.cum[idx + 1] - r.cum[idx]) * tt;
      routeInfo = { idx, at, along, off };
      if (off < 22 + Math.min(pos.acc, 20)) shown = at; // on the road: draw the dot on it
    }

    if (!layers.me) {
      layers.me = L.marker(shown, {
        icon: L.divIcon({
          className: "qm-me-icon",
          html: '<div class="qm-me"><div class="qm-me-pulse"></div><div class="qm-me-rot"><div class="qm-me-beam"></div><svg class="qm-me-arrow" viewBox="0 0 34 38"><path d="M17 3 L30 34 L17 27 L4 34 Z"/></svg></div><div class="qm-me-dot"></div></div>',
          iconSize: [0, 0],
        }),
        interactive: false,
        keyboard: false,
        zIndexOffset: 3000,
      }).addTo(map);
    } else {
      const from = layers.me.getLatLng();
      const t0 = performance.now();
      const dur = r ? dt : Math.min(dt, 800);
      cancelAnimationFrame(meAnimRef.current);
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / dur);
        const e = r ? k : k * (2 - k); // steady pace while driving / walking a route
        layers.me?.setLatLng([from.lat + (shown[0] - from.lat) * e, from.lng + (shown[1] - from.lng) * e]);
        if (k < 1) meAnimRef.current = requestAnimationFrame(step);
      };
      meAnimRef.current = requestAnimationFrame(step);
    }
    if (pos.acc > 25 && pos.acc < 3000 && !(r && routeInfo && routeInfo.off < 30)) {
      if (!layers.acc) layers.acc = L.circle([pos.lat, pos.lng], { radius: pos.acc, renderer: layers.area, className: "qm-acc", interactive: false }).addTo(map);
      else layers.acc.setLatLng([pos.lat, pos.lng]).setRadius(pos.acc);
    } else if (layers.acc) {
      layers.acc.remove();
      layers.acc = undefined;
    }
    turnMe();

    if (!r || !routeInfo) return;
    // arrived?
    if (meters(pos, r.place) <= (r.place.radius || 40) + Math.min(pos.acc, 40) * 0.5) {
      arrive(r.place);
      return;
    }
    // left the line → a new route (at most every 12 s)
    if (routeInfo.off > 50 + Math.min(pos.acc, 60) && Date.now() - lastFetchRef.current > 12000) {
      void startRoute(r.place, r.mode, true);
      return;
    }
    const { idx, along } = routeInfo;
    userIdxRef.current = idx;
    // The road already driven disappears: the line starts where the visitor is
    if (Date.now() - drawnAtRef.current > 1500) trimRoute([routeInfo.at, ...r.line.slice(idx + 1)]);
    const total = r.cum[r.cum.length - 1] || 0;
    const left = Math.max(0, total - along);
    // the next manoeuvre, and the Dahiah saying it: early with the real distance, then right at it
    const ni = r.steps.findIndex((st) => r.cum[st.idx] > along + 5);
    let next: RouteState["next"];
    if (ni >= 0) {
      const st = r.steps[ni];
      const d = r.cum[st.idx] - along;
      next = { i: ni, d };
      const when = announceAt(r.mode);
      const v = voiceRef.current!;
      if (d <= when.far && d >= when.minFar && !spokenRef.current.has(`${ni}f`)) {
        spokenRef.current.add(`${ni}f`);
        // said only if its sound is ready in time, so the distance it says is still true
        v.say(LINES.far(st, spokenDistance(d, en).text, en), 3500);
      } else if (d <= when.near && !spokenRef.current.has(`${ni}n`)) {
        spokenRef.current.add(`${ni}n`);
        spokenRef.current.add(`${ni}f`);
        v.say(LINES.near(st, en), 4000);
      }
      // the next few phrases, fetched before they are needed (at the distance they'll be said)
      for (const s2 of r.steps.slice(ni, ni + 3)) {
        v.prefetch(LINES.far(s2, spokenDistance(when.far, en).text, en));
        v.prefetch(LINES.near(s2, en));
      }
      if (d > when.far && d < when.far + 120) v.prefetch(LINES.far(st, spokenDistance(when.far - 10, en).text, en));
    }
    setRoute((cur) => (cur ? { ...cur, left, next, eta: cur.dist > 0 ? (cur.dur * left) / cur.dist : cur.eta } : cur));
    // following: the map moves at the dot's own pace, so the dot stays put on the screen
    if (followRef.current) map.panTo(shown, { animate: true, duration: dt / 1000, easeLinearity: 1, noMoveStart: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos]);

  const locate = () => {
    askCompass();
    const map = mapRef.current;
    const p = posRef.current;
    if (!p) {
      setShowLocNote(true);
      if (!locIssue) say(en ? "Finding where you are…" : "نحدد مكانك…");
      return;
    }
    if (routeRef.current && !followRef.current) return setFollow(true); // the follow effect flies there
    map?.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 16.5), { duration: 0.9 });
  };

  // ── routes ──
  function clearRoute() {
    for (const l of L_.current.route) l.remove();
    L_.current.route = [];
    routeLinesRef.current = [];
  }
  const routeLinesRef = useRef<L.Polyline[]>([]);
  function trimRoute(rest: LL[]) {
    if (rest.length < 2) return;
    for (const pl of routeLinesRef.current) pl.setLatLngs(rest);
  }
  function drawRoute(line: LL[], dest: Place, animate: boolean) {
    const map = mapRef.current;
    if (!map) return;
    clearRoute();
    const renderer = L_.current.routeR;
    const base = { renderer, lineCap: "round" as const, lineJoin: "round" as const, interactive: false };
    const edge = L.polyline(line, { ...base, color: "#6e2f1a", weight: 11, opacity: 0.95, className: "qm-route-case" }).addTo(map);
    const main = L.polyline(line, { ...base, color: "#e0773f", weight: 6.5, opacity: 1 }).addTo(map);
    const end = L.circleMarker([dest.lat, dest.lng], { renderer, radius: 8, className: "qm-route-dest", interactive: false }).addTo(map);
    L_.current.route = [edge, main, end];
    routeLinesRef.current = [edge, main];
    drawnAtRef.current = animate ? Date.now() : 0;
    const addFlow = () => {
      if (!L_.current.route.includes(main)) return;
      const flow = L.polyline(routeLinesRef.current[1]?.getLatLngs() as L.LatLng[] || line, { ...base, color: "#fff7ec", weight: 2.6, opacity: 0.95, dashArray: "1 13", className: "qm-route-flow" }).addTo(map);
      L_.current.route.push(flow);
      routeLinesRef.current.push(flow);
    };
    if (!animate) return addFlow();
    // the line draws itself from the visitor to the place
    for (const pl of [edge, main]) {
      const path = (pl as unknown as { _path?: SVGPathElement })._path;
      if (!path?.getTotalLength) continue;
      const len = path.getTotalLength();
      path.style.strokeDasharray = `${len}`;
      path.style.strokeDashoffset = `${len}`;
      path.getBoundingClientRect();
      path.style.transition = "stroke-dashoffset 1.3s cubic-bezier(0.45, 0, 0.2, 1)";
      path.style.strokeDashoffset = "0";
      setTimeout(() => {
        path.style.transition = "";
        path.style.strokeDasharray = "";
        path.style.strokeDashoffset = "";
      }, 1400);
    }
    setTimeout(addFlow, 1300);
  }

  async function startRoute(p: Place, modeWanted?: Mode, silent = false) {
    const map = mapRef.current;
    if (!map) return;
    askCompass();
    const me = posRef.current;
    if (!me) {
      pendingRef.current = p;
      setShowLocNote(true);
      if (!locIssue) say(en ? "Finding where you are…" : "نحدد مكانك عشان نرسم لك الطريق…");
      return;
    }
    const far = meters(me, p);
    if (far > 30000) {
      // Far from Al-Qasab: the full turn-by-turn directions take it from here
      openNavigation({ lat: p.lat, lng: p.lng, name: en ? p.nameEn : p.name });
      return;
    }
    if (far <= (p.radius || 40)) {
      arrive(p);
      return;
    }
    const mode: Mode = modeWanted || (far > 1300 ? "car" : "foot");
    lastFetchRef.current = Date.now();
    if (!silent) setRouting(true);
    let line: LL[] = [];
    let osrmSteps: any[] = [];
    let dist = far, dur = far / (mode === "car" ? 8 : 1.3), approx = false;
    try {
      const r = await fetchT(`${ROUTER(mode)}/${me.lng},${me.lat};${p.lng},${p.lat}?overview=full&geometries=geojson&steps=true`, {}, 15000);
      const d = await r.json();
      const rt = d?.routes?.[0];
      if (!rt) throw new Error("no route");
      line = rt.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as LL);
      osrmSteps = rt.legs?.[0]?.steps || [];
      dist = rt.distance;
      dur = rt.duration;
    } catch {
      line = [[me.lat, me.lng], [p.lat, p.lng]];
      approx = true;
    }
    if (line.length && meters({ lat: line[line.length - 1][0], lng: line[line.length - 1][1] }, p) > 15) line.push([p.lat, p.lng]);
    if (line.length && meters({ lat: line[0][0], lng: line[0][1] }, me) > 10) line.unshift([me.lat, me.lng]);
    setRouting(false);
    const cum = cumulative(line);
    const steps = parseSteps(osrmSteps, line, cum);
    const state: RouteState = { place: p, mode, line, cum, steps, dist, dur, approx, left: dist, eta: dur, at: Date.now() };
    routeRef.current = state;
    userIdxRef.current = 0;
    spokenRef.current = new Set();
    setRoute(state);
    drawRoute(line, p, !silent);
    turnMe();
    // The Dahiah's voice: «يلا نمشي!» (or «عدّلت لك الطريق»), the first turns fetched ahead
    const v = voiceRef.current!;
    const when = announceAt(mode);
    v.prefetch(LINES.arrive(en ? p.nameEn : p.name, en));
    for (const st of steps.slice(0, 3)) {
      v.prefetch(LINES.far(st, spokenDistance(when.far, en).text, en));
      v.prefetch(LINES.near(st, en));
    }
    v.say(silent ? LINES.reroute(en) : LINES.start(en));
    if (!silent) {
      setSheetOut(true);
      setTimeout(() => {
        setSel(null);
        selRef.current = null;
        setSheetOut(false);
      }, 240);
      setFollow(false);
      map.flyToBounds(L.latLngBounds(line.map((c) => L.latLng(c[0], c[1]))), { paddingTopLeft: [40, 150], paddingBottomRight: [40, 230], maxZoom: 17, duration: 1.1 });
      // then follow the visitor, Google-style, unless they move the map themselves
      const shownAt = Date.now();
      setTimeout(() => {
        if (routeRef.current?.place.id === p.id && dragAtRef.current < shownAt) setFollow(true);
      }, 3200);
    }
  }
  function stopRoute() {
    voiceRef.current?.stop();
    clearRoute();
    routeRef.current = null;
    setRoute(null);
    setFollow(false);
    requestAnimationFrame(turnMe);
  }
  useEffect(() => {
    if (follow && posRef.current && mapRef.current) mapRef.current.flyTo([posRef.current.lat, posRef.current.lng], Math.max(mapRef.current.getZoom(), 16.75), { duration: 0.9 });
  }, [follow]);

  function arrive(p: Place) {
    const wasRouting = !!routeRef.current;
    stopRoute();
    if (wasRouting) voiceRef.current?.say(LINES.arrive(en ? p.nameEn : p.name, en));
    if (readRated()[p.id]) {
      say(en ? `You've arrived at ${p.nameEn} 🎉` : `وصلت ${p.name} 🎉`);
      return;
    }
    setArrived(p);
  }

  const rate = (p: Place, stars: number) => {
    try {
      localStorage.setItem(RATED_KEY, JSON.stringify({ ...readRated(), [p.id]: stars }));
    } catch {
      /* private mode */
    }
    setRatings((r) => {
      const [avg, n] = r[p.id] || [0, 0];
      return { ...r, [p.id]: [Math.round(((avg * n + stars) / (n + 1)) * 10) / 10, n + 1] };
    });
    fetch("/api/place-rating", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, stars }) }).catch(() => {});
  };

  // Esc closes the sheet, then the map
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (arrived) setArrived(null);
      else if (selRef.current) closeSheet();
      else requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived, requestClose]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of places) c[p.cat] = (c[p.cat] || 0) + 1;
    return c;
  }, [places]);

  const near = sel && pos ? meters(pos, sel) : null;
  const style = origin ? ({ "--ox": `${origin.x}px`, "--oy": `${origin.y}px` } as React.CSSProperties) : undefined;

  return (
    <div ref={rootRef} className={`qm-root${closing ? " qm-closing" : ""}`} dir={en ? "ltr" : "rtl"} style={style} role="dialog" aria-modal="true" aria-label={en ? "Al-Qasab map" : "خريطة القصب"}>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <defs>
          <pattern id="qm-salt-pat" width="22" height="22" patternUnits="userSpaceOnUse">
            <rect width="22" height="22" style={{ fill: "var(--qm-salt-bg)" }} />
            <path d="M5 3l2 3-2 3-2-3z" style={{ fill: "var(--qm-salt-gem)" }} />
            <path d="M16 11l2.5 3.5L16 18l-2.5-3.5z" style={{ fill: "var(--qm-salt-gem)" }} />
            <circle cx="15" cy="5" r="1.1" fill="#9fc6c9">
              <animate attributeName="opacity" values="1;0.15;1" dur="2.4s" repeatCount="indefinite" />
            </circle>
            <circle cx="6" cy="17" r="0.9" fill="#9fc6c9">
              <animate attributeName="opacity" values="0.2;1;0.2" dur="3.1s" repeatCount="indefinite" />
            </circle>
          </pattern>
        </defs>
      </svg>

      <div ref={elRef} className="qm-map" />

      <header className="qm-top">
        <svg className="qm-crystal" viewBox="0 0 40 40" aria-hidden="true">
          <path d="M8 6h24l6 10-18 21L2 16z" fill="#fdf9f3" />
          <path d="M2 16h36M20 37 13 16l7-10 7 10z" fill="none" stroke="#c9a37f" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        <div className="qm-title">
          <b>{en ? "Al-Qasab map" : "خريطة القصب"}</b>
          <small>{en ? "Tap a place for photos, ratings and directions" : "اضغط على أي مكان: صوره وتقييمه ويوصلك له"}</small>
        </div>
        <button type="button" className="qm-iconbtn" onClick={requestClose} aria-label={en ? "Close map" : "سكّر الخريطة"}>
          <X className="qm-i" />
        </button>
      </header>

      {route && !sel && route.next && (
        <NavBanner step={route.steps[route.next.i]} dist={route.next.d} en={en} />
      )}

      <div className={`qm-chips${route && !sel ? " qm-chips-hide" : ""}`} role="toolbar" aria-label={en ? "Show" : "اعرض"}>
        <button type="button" className={`qm-chip${filter === "all" ? " qm-on" : ""}`} style={{ "--i": 0, "--c": "#7d3a22" } as React.CSSProperties} onClick={() => pickFilter("all")} aria-pressed={filter === "all"}>
          {en ? "All" : "الكل"}
        </button>
        {CATS.map((c, i) =>
          counts[c.id] ? (
            <button
              key={c.id}
              type="button"
              className={`qm-chip${filter === c.id ? " qm-on" : ""}`}
              style={{ "--i": i + 1, "--c": c.color } as React.CSSProperties}
              onClick={() => pickFilter(filter === c.id ? "all" : c.id)}
              aria-pressed={filter === c.id}
            >
              <span className="qm-dot" />
              {en ? c.en : c.ar}
              <em>{num(counts[c.id], en)}</em>
            </button>
          ) : null,
        )}
      </div>

      {status === "loading" && (
        <div className="qm-loading">
          <div>
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <path d="M8 6h24l6 10-18 21L2 16z" fill="#2f7f8c" opacity="0.25" />
              <path d="M8 6h24l6 10-18 21L2 16zM2 16h36M20 37 13 16l7-10 7 10z" fill="none" stroke="#2f7f8c" strokeWidth="2" strokeLinejoin="round" />
            </svg>
            {en ? "Drawing Al-Qasab…" : "نرسم لك القصب…"}
          </div>
        </div>
      )}

      {showLocNote && locIssue && (
        <div className="qm-note" role="status">
          <LocateFixed className="qm-i" style={{ color: "#1a73e8", marginTop: 2 }} />
          <span>
            {locIssue === "device-off"
              ? en
                ? "Your phone's location is off. Turn on Location in its settings, then come back."
                : "خدمة الموقع مقفلة في جوالك، فعّلها من الإعدادات وارجع للخريطة."
              : locIssue === "site-denied"
                ? en
                  ? "The site isn't allowed to see your location. Allow it from the lock icon next to the address."
                  : "الموقع ما عنده إذن يشوف مكانك، اسمح له من رمز القفل جنب الرابط."
                : en
                  ? "We can't find your location right now. Try again outdoors."
                  : "ما قدرنا نحدد مكانك الحين، جرّب وأنت برا المبنى."}
            {pendingRef.current && (
              <>
                {" "}
                <button
                  type="button"
                  style={{ fontWeight: 700, color: "#a5492a", textDecoration: "underline" }}
                  onClick={() => {
                    const p = pendingRef.current!;
                    pendingRef.current = null;
                    setShowLocNote(false);
                    openNavigation({ lat: p.lat, lng: p.lng, name: en ? p.nameEn : p.name });
                  }}
                >
                  {en ? "Pick a start point instead" : "اختر نقطة البداية بنفسك"}
                </button>
              </>
            )}
          </span>
          <button type="button" className="qm-x" onClick={() => setShowLocNote(false)} aria-label={en ? "Dismiss" : "إخفاء"}>
            <X className="qm-i" />
          </button>
        </div>
      )}

      {toast && (
        <div key={toast.k} className="qm-toast" role="status">
          {toast.t}
        </div>
      )}

      <div className={`qm-fabs${sel ? " qm-fabs-hide" : route ? " qm-fabs-up" : ""}`}>
        <div className="qm-zoom">
          <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label={en ? "Zoom in" : "تكبير"}>
            <Plus className="qm-i" />
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label={en ? "Zoom out" : "تصغير"}>
            <Minus className="qm-i" />
          </button>
        </div>
        <button
          type="button"
          className={`qm-layer${satOn ? " qm-layer-on" : ""}`}
          onClick={() => {
            const v = !satOn;
            setSatOn(v);
            try {
              localStorage.setItem("dahiah:map-sat", v ? "1" : "0");
            } catch {
              /* private mode */
            }
          }}
          aria-pressed={satOn}
          title={en ? "Satellite view" : "عرض القمر الصناعي"}
        >
          <span className="qm-layer-thumb" aria-hidden="true" />
          {satOn ? (en ? "Map" : "الخريطة") : en ? "Satellite" : "قمر صناعي"}
        </button>
        {!satOn && (
        <button
          type="button"
          className={`qm-fab qm-fab-terrain${terrainOn ? " qm-fab-pick" : ""}`}
          onClick={() => {
            const v = !terrainOn;
            setTerrainOn(v);
            try {
              localStorage.setItem("dahiah:map-terrain", v ? "1" : "0");
            } catch {
              /* private mode */
            }
          }}
          aria-pressed={terrainOn}
          aria-label={en ? "Terrain" : "التضاريس"}
          title={en ? "Terrain" : "التضاريس"}
        >
          <Mountain className="qm-i" />
        </button>
        )}
        <button
          type="button"
          className={`qm-fab${follow ? " qm-fab-on" : ""}${route && !follow ? " qm-fab-call" : ""}`}
          onClick={locate}
          aria-label={en ? "My location" : "موقعي"}
          title={en ? "My location" : "موقعي"}
        >
          <LocateFixed className="qm-i" />
        </button>
      </div>

      {sel && (
        <PlaceSheet
          key={sel.id}
          p={sel}
          en={en}
          out={sheetOut}
          rating={ratings[sel.id]}
          near={near}
          rated={!!readRated()[sel.id]}
          busy={routing}
          onClose={closeSheet}
          onGo={() => {
            voiceRef.current?.unlock();
            void startRoute(sel);
          }}
          onRate={() => setArrived(sel)}
          onAsk={
            onAsk && !sel.osm
              ? () => {
                  const q = en ? `Tell me about ${sel.nameEn}` : `وش تعرف عن ${sel.name}؟`;
                  requestClose();
                  setTimeout(() => onAsk(q), 360);
                }
              : undefined
          }
        />
      )}

      {route && !sel && (
        <div className="qm-routebar" role="region" aria-label={en ? "Directions" : "الطريق"}>
          <div className="qm-route-top">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="qm-route-num">
                <b>{fmtMin(route.eta, en)}</b>
                <span>{fmtDist(route.left, en)}</span>
              </div>
              <div className="qm-route-to">
                {en ? "To " : "إلى "}
                <b>{en ? route.place.nameEn : route.place.name}</b>
              </div>
            </div>
            <button type="button" className="qm-close" onClick={stopRoute} aria-label={en ? "End directions" : "إنهاء الطريق"}>
              <X className="qm-i" />
            </button>
          </div>
          <div className="qm-modes">
            <button type="button" className={`qm-mode${route.mode === "car" ? " qm-on" : ""}`} onClick={() => route.mode !== "car" && void startRoute(route.place, "car", true)}>
              <Car className="qm-i" />
              {en ? "Drive" : "سيارة"}
            </button>
            <button type="button" className={`qm-mode${route.mode === "foot" ? " qm-on" : ""}`} onClick={() => route.mode !== "foot" && void startRoute(route.place, "foot", true)}>
              <Footprints className="qm-i" />
              {en ? "Walk" : "مشي"}
            </button>
            <button
              type="button"
              className={`qm-mode${muted ? "" : " qm-voice-on"}`}
              onClick={() => {
                const m = !muted;
                setMuted(m);
                try {
                  localStorage.setItem("dahiah:map-muted", m ? "1" : "0");
                } catch {
                  /* private mode */
                }
                if (m) voiceRef.current?.stop();
                else {
                  voiceRef.current!.muted = false;
                  voiceRef.current?.unlock();
                  const nx = route.next ? route.steps[route.next.i] : null;
                  voiceRef.current?.say(nx ? LINES.far(nx, spokenDistance(route.next!.d, en).text, en) : LINES.start(en));
                }
              }}
              aria-pressed={!muted}
              title={en ? "The Dahiah's voice guidance" : "صوت الداهية يوجّهك"}
            >
              {muted ? <VolumeX className="qm-i" /> : <Volume2 className="qm-i" />}
              {muted ? (en ? "Voice off" : "الصوت مقفل") : en ? "Voice on" : "الصوت شغّال"}
            </button>
          </div>
          {route.approx && <div className="qm-approx">{en ? "Approximate line (the route service didn't answer)." : "خط تقريبي (خدمة الطرق ما ردّت الحين)."}</div>}
        </div>
      )}

      {arrived && <ArriveCard p={arrived} en={en} onRate={(n) => rate(arrived, n)} onClose={() => setArrived(null)} />}
    </div>
  );
}

// ═══════════════════════════ pieces ═══════════════════════════
type PublicFamily = { id: string; key: string; name: string; owner: string; cats: string[]; products: string; phone: string; whatsapp: boolean; social: string; order: string[]; area: string; lat: number; lng: number; photos: number };
// A registration that rents out rest houses / chalets goes in «الاستراحات», not «الأسر المنتجة»
const isRestHouse = (f: { name: string; cats: string[]; products: string }) =>
  f.cats.includes("استراحات وشاليهات") || /استراح|شاليه|شالية|منتجع|بيوت ريفي|نزل/.test(f.name + " " + f.products);
/** The guide's (or OpenStreetMap's) pin of a rest house that has registered itself */
const shadowed = (p: Place, fams: Place[]) =>
  p.cat === "rest" && !p.family && fams.some((f) => f.cat === "rest" && meters(f, p) < (p.osm ? 150 : 500));
function familyPlace(f: PublicFamily): Place {
  return {
    id: f.id,
    cat: isRestHouse(f) ? "rest" : "family",
    name: f.name,
    nameEn: f.name,
    lat: f.lat,
    lng: f.lng,
    about: f.products,
    aboutEn: f.products,
    radius: 45,
    photos: Array.from({ length: Math.min(3, f.photos || 0) }, (_, i) => ({ src: `/api/families-photo?id=${encodeURIComponent(f.key)}&i=${i}`, cap: "", capEn: "" })),
    family: { key: f.key, owner: f.owner, cats: f.cats, products: f.products, phone: f.phone, whatsapp: f.whatsapp, social: f.social, order: f.order, area: f.area, photos: f.photos },
  };
}

function TurnIcon({ s }: { s: NavStep }) {
  if (/roundabout|rotary/.test(s.type)) return <RotateCw className="qm-turn-i" />;
  const m = s.modifier || "";
  if (m === "left" || m === "sharp left" || (s.type === "end of road" && /left/.test(m))) return <CornerUpLeft className="qm-turn-i" />;
  if (m === "right" || m === "sharp right" || (s.type === "end of road" && /right/.test(m))) return <CornerUpRight className="qm-turn-i" />;
  if (/left/.test(m)) return <ArrowUpLeft className="qm-turn-i" />;
  if (/right/.test(m)) return <ArrowUpRight className="qm-turn-i" />;
  return <ArrowUp className="qm-turn-i" />;
}
/** Google-style banner: the next turn, how far, and the road it leads onto */
function NavBanner({ step, dist, en }: { step: NavStep; dist: number; en: boolean }) {
  return (
    <div className="qm-navbar" role="status" aria-live="polite">
      <div className="qm-navbar-icon">
        <TurnIcon s={step} />
      </div>
      <div className="qm-navbar-text">
        <b>{fmtDist(dist, en)}</b>
        <span>{phrase(step, en, false)}</span>
        {step.name && <small>{en ? `onto ${step.name}` : `على ${step.name}`}</small>}
      </div>
    </div>
  );
}

function Stars({ value, en }: { value: number; en: boolean }) {
  const five = [0, 1, 2, 3, 4];
  return (
    <span className="qm-stars" role="img" aria-label={en ? `${value} out of 5` : `${value} من ٥`}>
      <div>
        {five.map((i) => (
          <Star key={i} />
        ))}
      </div>
      <div className="qm-stars-on" style={{ width: `${Math.max(0, Math.min(100, (value / 5) * 100))}%` }}>
        {five.map((i) => (
          <Star key={i} fill="currentColor" />
        ))}
      </div>
    </span>
  );
}

function PlaceSheet({
  p,
  en,
  out,
  rating,
  near,
  rated,
  busy,
  onClose,
  onGo,
  onRate,
  onAsk,
}: {
  p: Place;
  en: boolean;
  out: boolean;
  rating?: [number, number];
  near: number | null;
  rated: boolean;
  busy: boolean;
  onClose: () => void;
  onGo: () => void;
  onRate: () => void;
  onAsk?: () => void;
}) {
  const c = CAT[p.cat];
  const cv = { "--c": c.color } as React.CSSProperties;
  const about = en ? p.aboutEn : p.about;
  return (
    <section className={`qm-sheet${out ? " qm-out" : ""}`} style={cv} aria-label={en ? p.nameEn : p.name}>
      <div className="qm-grab" aria-hidden="true" />
      <div className="qm-sheet-body">
        {p.photos?.length ? (
          <>
            <div className="qm-photos">
              {p.photos.map((ph, i) => (
                <figure key={ph.src} className="qm-photo" style={{ "--i": i, margin: 0 } as React.CSSProperties}>
                  <img src={ph.src} alt={(en ? ph.capEn : ph.cap) || (en ? p.nameEn : p.name)} loading={i < 2 ? "eager" : "lazy"} />
                  {(en ? ph.capEn : ph.cap) && <span>{en ? ph.capEn : ph.cap}</span>}
                </figure>
              ))}
            </div>
            <div className="qm-credit">
              <Camera className="qm-i" style={{ width: 12, height: 12 }} />
              {p.family ? (en ? "Photos from the family" : "صور من الأسرة نفسها") : en ? "Visitors' photos from Google Maps" : "صور الزوار من خرائط قوقل"}
            </div>
          </>
        ) : (
          <div className="qm-noimg" style={cv}>
            <span dangerouslySetInnerHTML={{ __html: ICON[p.cat] }} />
            <small>{en ? "No photos of it yet" : "ما عندنا صور له للحين"}</small>
          </div>
        )}

        <div className="qm-head">
          <div style={{ minWidth: 0 }}>
            <h3>{en ? p.nameEn : p.name}</h3>
            <span className="qm-kind">
              <i />
              {en ? c.oneEn : c.one}
            </span>
          </div>
          <button type="button" className="qm-close" onClick={onClose} aria-label={en ? "Close" : "إغلاق"}>
            <X className="qm-i" />
          </button>
        </div>

        <div className="qm-rating">
          {rating && rating[1] > 0 ? (
            <>
              <b>{num(rating[0], en, 1)}</b>
              <Stars value={rating[0]} en={en} />
              <span>{en ? `${rating[1]} rating${rating[1] === 1 ? "" : "s"} by Dahiah visitors` : `${num(rating[1], en)} ${rating[1] === 1 ? "تقييم" : rating[1] === 2 ? "تقييمين" : "تقييم"} من زوار الداهية`}</span>
            </>
          ) : (
            <>
              <Stars value={0} en={en} />
              <span>{en ? "No ratings yet. Rate it when you get there." : "ما أحد قيّمه للحين، قيّمه أول ما توصل."}</span>
            </>
          )}
        </div>

        {about && <p className="qm-about">{about}</p>}

        {near != null && (
          <div className="qm-meta">
            <span>
              <Navigation className="qm-i" style={{ width: 13, height: 13 }} />
              {near < (p.radius || 40) ? (en ? "You're here" : "أنت هنا") : en ? `${fmtDist(near, en)} from you` : `يبعد عنك ${fmtDist(near, en)}`}
            </span>
          </div>
        )}

        {p.family && <FamilyInfo f={p.family} name={p.name} en={en} />}

        <div className="qm-actions">
          <button type="button" className="qm-btn qm-go" onClick={onGo} disabled={busy}>
            <Navigation className="qm-i" />
            {busy ? (en ? "Drawing the way…" : "نرسم الطريق…") : en ? "Take me there" : "وصّلني"}
          </button>
          {near != null && near < Math.max(250, (p.radius || 40) * 1.5) && !rated ? (
            <button type="button" className="qm-btn" onClick={onRate}>
              <Star className="qm-i" />
              {en ? "Rate" : "قيّمه"}
            </button>
          ) : onAsk ? (
            <button type="button" className="qm-btn" onClick={onAsk}>
              <MessageCircle className="qm-i" />
              {en ? "Ask Al-Dahiya" : "اسأل الداهية"}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** What a family sells, how to order, and the WhatsApp / call buttons */
function FamilyInfo({ f, name, en }: { f: NonNullable<Place["family"]>; name: string; en: boolean }) {
  const intl = "966" + f.phone.replace(/^0/, "");
  const hello = encodeURIComponent(en ? `Hello ${name}, I found you on the Al-Dahiah map of Al-Qasab.` : `السلام عليكم، شفت ${name} في خريطة الداهية للقصب.`);
  const social = f.social && !/^(لا ?يوجد|لايوجد|ما ?فيه|-|no)$/i.test(f.social.trim()) ? f.social.trim() : "";
  return (
    <div className="qm-fam">
      {f.cats.some((c) => c !== "غير ذلك") && (
        <div className="qm-fam-tags">
          {f.cats.filter((c) => c !== "غير ذلك").map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
      )}
      <dl>
        {f.owner && (
          <>
            <dt>{en ? "Run by" : "صاحب المشروع"}</dt>
            <dd>{f.owner}</dd>
          </>
        )}
        {f.order.length > 0 && (
          <>
            <dt>{en ? "Ordering" : "الطلب"}</dt>
            <dd>{f.order.join(en ? ", " : "، ")}</dd>
          </>
        )}
        {f.area && (
          <>
            <dt>{en ? "Where" : "المكان"}</dt>
            <dd>{f.area}</dd>
          </>
        )}
        {social && (
          <>
            <dt>{en ? "Accounts" : "حساباتهم"}</dt>
            <dd dir="ltr" style={{ textAlign: "start" }}>{social}</dd>
          </>
        )}
      </dl>
      <div className="qm-fam-contact">
        {f.whatsapp && (
          <a className="qm-btn qm-wa" href={`https://wa.me/${intl}?text=${hello}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle className="qm-i" />
            {en ? "WhatsApp" : "واتساب"}
          </a>
        )}
        <a className="qm-btn" href={`tel:${f.phone}`}>
          <Phone className="qm-i" />
          {en ? "Call" : "اتصال"}
        </a>
      </div>
    </div>
  );
}

function ArriveCard({ p, en, onRate, onClose }: { p: Place; en: boolean; onRate: (n: number) => void; onClose: () => void }) {
  const [stars, setStars] = useState(0);
  const [sent, setSent] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const sparks = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        const r = 90 + (i % 3) * 30;
        return { x: `${Math.cos(a) * r}px`, y: `${Math.sin(a) * r}px`, t: `${(i % 4) * 60}ms` };
      }),
    [],
  );
  const pick = (n: number) => {
    if (sent) return;
    setStars(n);
    onRate(n);
    setTimeout(() => setSent(true), 550);
  };
  useEffect(() => {
    if (!sent) return;
    const id = setTimeout(() => closeRef.current(), 2600);
    return () => clearTimeout(id);
  }, [sent]);
  const name = en ? p.nameEn : p.name;
  return (
    <div className="qm-modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="qm-card" role="dialog" aria-label={en ? `Rate ${name}` : `قيّم ${name}`}>
        {sparks.map((s, i) => (
          <span key={i} className="qm-spark" style={{ "--x": s.x, "--y": s.y, "--t": s.t } as React.CSSProperties} />
        ))}
        <div className="qm-badge">{sent ? <Star fill="currentColor" /> : <span dangerouslySetInnerHTML={{ __html: ICON[p.cat] }} style={{ width: 36, height: 36, display: "grid" }} />}</div>
        {sent ? (
          <>
            <h4>{en ? "Thank you!" : "يعطيك العافية!"}</h4>
            <p>{en ? "Your rating helps the next visitors." : "تقييمك وصل، وبيفيد الزوار اللي بعدك."}</p>
          </>
        ) : (
          <>
            <h4>{en ? `You've arrived at ${name}!` : `وصلت ${name}!`}</h4>
            <p>{en ? "How was it? One tap is enough." : "وش رأيك فيه؟ ضغطة وحدة تكفي."}</p>
            <div className="qm-rate" role="radiogroup" aria-label={en ? "Stars" : "النجوم"}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={stars === n}
                  className={n <= stars ? "qm-on" : ""}
                  style={{ "--i": n } as React.CSSProperties}
                  onClick={() => pick(n)}
                  aria-label={en ? `${n} star${n > 1 ? "s" : ""}` : `${n} من ٥`}
                >
                  <Star />
                </button>
              ))}
            </div>
            <button type="button" className="qm-later" onClick={onClose}>
              {en ? "Later" : "بعدين"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
