import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./qasabMap.css";
import { Camera, Car, Footprints, LocateFixed, MessageCircle, Minus, Navigation, Plus, Star, Volume2, X } from "lucide-react";
import type { Language } from "../i18n";
import { AL_QASAB_CAFES } from "../../server/alQasabScope.ts";
import { OVERPASS, QUERY, shapeOverpass, type LL, type MapData } from "../../server/qasabMapData.ts";
import { openNavigation } from "./NavigateSheet";

// «خريطة القصب» (owner, 29 Nov): the guide's own drawn map of Al-Qasab. Roads, their names, the salt
// pans and every fuel station, café and restaurant come from OpenStreetMap (credited on the map); the
// guide's own places (the two salt pans, the village cafés, the landmarks) carry their photos. Tap a
// place for its photos and its rating by Dahiah visitors, «وصّلني» draws the way there from the
// visitor's blue arrow, and on arrival a star rating pops up. Google Maps itself can't be copied.

type Cat = "salt" | "cafe" | "food" | "fuel" | "sight";
type Photo = { src: string; cap: string; capEn: string };
type Place = {
  id: string;
  cat: Cat;
  name: string;
  nameEn: string;
  lat: number;
  lng: number;
  about?: string;
  aboutEn?: string;
  photos?: Photo[];
  featured?: boolean;
  /** How close counts as «وصلت» (metres) */
  radius?: number;
  osm?: boolean;
};
type Pos = { lat: number; lng: number; acc: number; speed: number | null; heading: number | null };
type Mode = "car" | "foot";
type RouteState = { place: Place; mode: Mode; line: LL[]; dist: number; dur: number; approx?: boolean; left: number; eta: number };

// ── icons drawn inside the pins (24×24, stroke) ──
const SVG = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON: Record<Cat, string> = {
  salt: SVG('<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18"/><path d="M12 21 8.5 9 12 3l3.5 6z"/>'),
  cafe: SVG('<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 2.5c-.8 1 .8 2 0 3M12 2.5c-.8 1 .8 2 0 3"/>'),
  food: SVG('<path d="M4 2v6a3 3 0 0 0 3 3v11"/><path d="M10 2v6a3 3 0 0 1-3 3"/><path d="M7 2v5"/><path d="M19 15V2a4 4 0 0 0-4 4v7c0 1.1.9 2 2 2h2zm0 0v7"/>'),
  fuel: SVG('<path d="M4 22V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v17"/><path d="M3 22h12"/><path d="M4 10h10"/><path d="M14 13h2a2 2 0 0 1 2 2v2.5a1.5 1.5 0 0 0 3 0V9l-3-3"/>'),
  sight: SVG('<path d="M4 21h16"/><path d="M6 21V10h12v11"/><path d="m5 10 1.75-3.5L8.5 10l1.75-3.5L12 10l1.75-3.5L15.5 10l1.75-3.5L19 10"/><path d="M10.5 21v-4a1.5 1.5 0 0 1 3 0v4"/>'),
};
const CATS: { id: Cat; ar: string; en: string; one: string; oneEn: string; color: string }[] = [
  { id: "salt", ar: "الممالح", en: "Salt pans", one: "مملحة", oneEn: "Salt pan", color: "#2f7f8c" },
  { id: "cafe", ar: "القهاوي", en: "Cafés", one: "مقهى", oneEn: "Café", color: "#8c4229" },
  { id: "food", ar: "المطاعم", en: "Food", one: "مطعم", oneEn: "Restaurant", color: "#c2410c" },
  { id: "fuel", ar: "المحطات", en: "Fuel", one: "محطة وقود", oneEn: "Fuel station", color: "#56636f" },
  { id: "sight", ar: "المعالم", en: "Sights", one: "معلم", oneEn: "Landmark", color: "#a5492a" },
];
const CAT = Object.fromEntries(CATS.map((c) => [c.id, c])) as Record<Cat, (typeof CATS)[number]>;

// ── the guide's own places ──
const ph = (f: string, cap: string, capEn: string): Photo => ({ src: `/images/places/${f}.jpg`, cap, capEn });
const CAFE_EN: Record<string, string> = { bdor_coffee: "Bdor Coffee", art_coffee: "Art Coffee", shahi_nagea: "Shahi Nagea (tea)", diwaniyat_al_manie: "Diwaniyat Al-Manie" };
const CAFES: Place[] = AL_QASAB_CAFES.map((c) => ({
  id: c.id,
  cat: /ديوانية/.test(c.name) ? "sight" : "cafe",
  name: c.name,
  nameEn: CAFE_EN[c.id] || c.name,
  lat: c.coordinates.lat,
  lng: c.coordinates.lng,
  about: c.description,
  aboutEn: /ديوانية/.test(c.name) ? "A heritage diwaniya in the old village." : "A café inside the heritage village, open all year.",
  radius: 35,
}));
const CURATED: Place[] = [
  {
    id: "muqhim_pan",
    cat: "salt",
    featured: true,
    name: "مملحة المقحم النموذجية",
    nameEn: "Al-Muqhim Model Salt Pan",
    lat: 25.260929,
    lng: 45.548462,
    radius: 160,
    about: "مملحة نموذجية مفتوحة للزوار: ممشى خشبي فوق أحواض الملح وأكواخ خوص، وكشك تشتري منه ملح القصب الطبيعي.",
    aboutEn: "A model salt pan open to visitors: a wooden walkway over the salt basins, reed huts and a kiosk selling Al-Qasab's natural salt.",
    photos: [
      ph("muqhim-visitors-walkway", "زوار على الممشى الخشبي بين أكواخ الخوص", "Visitors on the wooden walkway between reed huts"),
      ph("muqhim-wooden-bridge", "الجسر الخشبي وأحواض الملح في الفجر", "The wooden bridge over the salt basins at dawn"),
      ph("muqhim-entrance-stone", "الصخرة عند المدخل وأحواض المملحة", "The stone at the entrance, with the basins"),
      ph("muqhim-salt-booth", "كشك الملح الطبيعي", "The natural salt kiosk"),
      ph("muqhim-sign-new", "لوحة المملحة والأكواخ خلفها", "The salt pan's sign with the huts behind"),
    ],
  },
  {
    id: "salt_flat",
    cat: "salt",
    featured: true,
    name: "مملحة القصب (الجفار)",
    nameEn: "Al-Qasab salt pans (Al-Jifar)",
    lat: 25.2476596,
    lng: 45.5482554,
    radius: 320,
    about: "ممالح القصب الأصلية: أحواض يتبخّر فيها الماء المالح ويطلع منها ملح القصب من مئات السنين.",
    aboutEn: "Al-Qasab's original salt pans: basins where brine evaporates into the salt the town has made for centuries.",
    photos: [
      ph("mamlaha-harvest", "أكوام الملح الأبيض جنب الأحواض وقت الاستخراج", "White salt heaps by the basins at harvest"),
      ph("mamlaha-basins", "أحواض التبخير في الممالح", "Evaporation basins"),
      ph("mamlaha-crystal-pool", "بلورات الملح في حوض الماء المالح", "Salt crystals in a brine pool"),
      ph("mamlaha-salt-heaps", "صف أكوام الملح على امتداد الممالح", "Rows of salt heaps along the pans"),
      ph("mamlaha-green-pool", "حوض ماء مالح صافي وعلى حافته قشرة الملح", "A clear brine pool rimmed with salt"),
      ph("mamlaha-salt-hill", "تلّة ملح على طرف حوض التبخير", "A hill of salt at a basin's edge"),
    ],
  },
  ...CAFES,
  {
    id: "heritage_village",
    cat: "sight",
    featured: true,
    name: "القرية التراثية",
    nameEn: "Heritage village",
    lat: 25.2987325,
    lng: 45.5050328,
    radius: 120,
    about: "الديرة القديمة: بيوت طين وأزقة مسقوفة بالخشب والجريد، وفيها المقاهي والدكاكين.",
    aboutEn: "The old town: mud houses and lanes roofed with wood and palm fronds, with its cafés and shops.",
    photos: [
      ph("village-gate-season", "بوابة القرية التراثية بأبراجها", "The village gate and its towers"),
      ph("village-corridor", "ممر مسقوف بالخشب والجريد", "A lane roofed with wood and palm fronds"),
    ],
  },
  {
    id: "ibn_zahim_palace",
    cat: "sight",
    name: "قصر الشيخ عبدالله بن زاحم",
    nameEn: "Sheikh Abdullah bin Zahim palace",
    lat: 25.298999,
    lng: 45.5072916,
    radius: 60,
    about: "قصر طيني جنب الجامع، فيه مجالس نجدية ووثائق وصور من تاريخ الدولة.",
    aboutEn: "A mud palace by the mosque, with Najdi majlises and documents and photos from the state's history.",
    photos: [
      ph("zahim-entrance", "مدخل القصر واللوحة التعريفية", "The palace entrance and its sign"),
      ph("zahim-reception-hall", "مجلس الاستقبال بسقفه الخشبي", "The reception hall with its wooden ceiling"),
      ph("zahim-hall-columns", "القاعة بأعمدتها البيضاء", "The hall with its white columns"),
      ph("zahim-majlis-carpets", "مجلس نجدي مفروش بالسجاد", "A carpeted Najdi majlis"),
    ],
  },
  {
    id: "obaidi_souq",
    cat: "sight",
    name: "سوق العبيدي",
    nameEn: "Souq Al-Obaidi",
    lat: 25.2991872,
    lng: 45.5063997,
    radius: 60,
    about: "من أقدم أسواق نجد، دكاكين بأعمدة بيضاء وأبواب خشبية.",
    aboutEn: "One of Najd's oldest markets: shops with white pillars and wooden doors.",
    photos: [
      ph("souq-street", "دكاكين سوق العبيدي", "The shops of Souq Al-Obaidi"),
      ph("souq-mud-house", "بيت طيني بزخارفه النجدية", "A mud house with Najdi decoration"),
      ph("souq-gate", "بوابة طينية عند السوق", "A mud gate by the souq"),
    ],
  },
  {
    id: "rashid_house",
    cat: "sight",
    name: "منزل الراشد التراثي",
    nameEn: "Al-Rashid heritage house",
    lat: 25.2978335,
    lng: 45.5067437,
    radius: 50,
    about: "منزل مبني على السور القديم ويضم أحد أبراجه، دورين فيها ١٤ غرفة.",
    aboutEn: "A house built on the old town wall, taking in one of its towers: two floors, 14 rooms.",
    photos: [ph("rashid-sign", "لوحة بيت الراشد للتراث", "The Al-Rashid house sign"), ph("rashid-wall-towers", "السور الطيني وأبراجه", "The mud wall and its towers")],
  },
  {
    id: "marqab",
    cat: "sight",
    name: "مرقب القصب",
    nameEn: "Al-Qasab watchtower",
    lat: 25.303187,
    lng: 45.509456,
    radius: 50,
    about: "برج مراقبة طيني قديم كانوا يراقبون منه البلدة وما حولها.",
    aboutEn: "An old mud watchtower that once guarded the town.",
  },
  {
    id: "sabkha",
    cat: "sight",
    name: "صبخة القصب",
    nameEn: "Al-Qasab Sabkha",
    lat: 25.2664295,
    lng: 45.5109836,
    radius: 300,
    about: "أرض مفتوحة جنوب البلدة يجلسون فيها الناس بالليل للقهوة وتأمّل النجوم، وجوّها أبرد في الصيف.",
    aboutEn: "An open plain south of town where people sit at night for coffee and stars; it stays cooler in summer.",
    photos: [ph("sabkha-night", "جلسة ليلية على أرض الصبخة", "A night sitting on the Sabkha"), ph("sabkha-pink-lake", "ماء الصبخة الوردي", "The Sabkha's pink water")],
  },
  {
    id: "king_salman_park",
    cat: "sight",
    name: "حديقة الملك سلمان",
    nameEn: "King Salman Park",
    lat: 25.3037518,
    lng: 45.5331749,
    radius: 120,
    about: "حديقة البلدة الكبيرة للعوائل والأطفال.",
    aboutEn: "The town's big park for families and children.",
  },
  {
    id: "birds_museum",
    cat: "sight",
    name: "متحف ومحمية طيور الوشم",
    nameEn: "Al-Washm bird museum and reserve",
    lat: 25.2546554,
    lng: 45.4738085,
    radius: 120,
    about: "متحف ومحمية لطيور منطقة الوشم.",
    aboutEn: "A museum and reserve for the birds of Al-Washm.",
  },
];

const TOWN: L.LatLngBoundsExpression = [
  [25.2455, 45.5015],
  [25.3055, 45.5525],
];
const CENTER: L.LatLngExpression = [25.2775, 45.524];
const ROUTER = (m: Mode) => `https://routing.openstreetmap.de/routed-${m}/route/v1/${m === "car" ? "driving" : "foot"}`;
const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const RATED_KEY = "dahiah:map-rated";

// ── small helpers ──
function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const KX = 111320 * Math.cos((25.28 * Math.PI) / 180);
const KY = 110540;
const xy = (p: LL) => [p[1] * KX, p[0] * KY] as const;
function distToSeg(p: LL, a: LL, b: LL) {
  const [px, py] = xy(p), [ax, ay] = xy(a), [bx, by] = xy(b);
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const bearing = (a: LL, b: LL) => {
  const [ax, ay] = xy(a), [bx, by] = xy(b);
  return ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number, en: boolean, d = 0) => n.toLocaleString(en ? "en-US" : "ar-SA", { maximumFractionDigits: d, minimumFractionDigits: d });
function fmtDist(m: number, en: boolean) {
  if (m < 950) return en ? `${num(Math.max(10, Math.round(m / 10) * 10), en)} m` : `${num(Math.max(10, Math.round(m / 10) * 10), en)} م`;
  const km = m / 1000;
  return en ? `${num(km, en, km < 10 ? 1 : 0)} km` : `${num(km, en, km < 10 ? 1 : 0)} كم`;
}
function fmtMin(s: number, en: boolean) {
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return en ? `${num(m, en)} min` : m === 1 ? "دقيقة" : m === 2 ? "دقيقتين" : `${num(m, en)} ${m <= 10 ? "دقايق" : "دقيقة"}`;
  const h = Math.floor(m / 60), r = m % 60;
  return en ? `${h} h ${r ? `${r} min` : ""}` : `${num(h, en)} ساعة${r ? ` و${num(r, en)} د` : ""}`;
}
async function fetchT(url: string, init: RequestInit, ms: number) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}
const readRated = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(RATED_KEY) || "{}") || {};
  } catch {
    return {};
  }
};

// The drawn map: from the site (saved copy of OpenStreetMap), else straight from OpenStreetMap
let DATA: MapData | null = null;
async function loadData(): Promise<MapData | null> {
  if (DATA) return DATA;
  try {
    const r = await fetchT("/api/qasab-map", {}, 20000);
    if (r.ok) {
      const d = (await r.json()) as MapData;
      if (d?.roads?.length > 20) return (DATA = d);
    }
  } catch {
    /* next */
  }
  for (const url of OVERPASS.slice(0, 1)) {
    try {
      const r = await fetchT(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(QUERY()) }, 20000);
      if (!r.ok) continue;
      const d = shapeOverpass(await r.json());
      if (d.roads.length > 20) return (DATA = d);
    } catch {
      /* next */
    }
  }
  return null;
}

function withOsm(pois: MapData["pois"]): Place[] {
  const out = [...CURATED];
  for (const p of pois) {
    if (CURATED.some((c) => (c.cat === p.t || c.name === p.n) && meters(c, p) < 60)) continue;
    out.push({
      id: p.id,
      cat: p.t,
      name: p.n,
      nameEn: p.ne || (p.t === "fuel" ? "Fuel station" : p.n),
      lat: p.lat,
      lng: p.lng,
      osm: true,
      featured: /رغيف/.test(p.n),
      radius: p.t === "fuel" ? 45 : 35,
    });
  }
  return out;
}

// ── road drawing (canvas) ──
const ROAD = {
  day: { fill: ["#f7d3a6", "#fffaf2", "#fffdf9"], edge: ["#c99263", "#d8bd9b", "#e3d1bc"] },
  night: { fill: ["#a26a43", "#5d4031", "#4a3329"], edge: ["#2e1c13", "#2b1a12", "#29180f"] },
};
const roadW = (k: number, z: number) => Math.max([1.8, 1.1, 0.5][k], Math.min([6.5, 4.6, 2.8][k] * Math.pow(1.5, z - 15), [30, 24, 18][k]));
const edgeW = (k: number, z: number) => roadW(k, z) + (z >= 14 ? (k === 0 ? 2.6 : 2) : 1);

type Label = { name: string; k: number; at: LL; a: LL; b: LL; deg: number; w: number; m: L.Marker };
function bestRun(lines: LL[][]) {
  let best: { a: LL; b: LL; len: number } | null = null;
  for (const c of lines) {
    let i0 = 0;
    for (let i = 1; i < c.length; i++) {
      const next = c[i + 1];
      const bend = next ? Math.abs(((bearing(c[i], next) - bearing(c[i0], c[i]) + 540) % 360) - 180) : 999;
      if (bend > 22) {
        const [ax, ay] = xy(c[i0]), [bx, by] = xy(c[i]);
        const len = Math.hypot(bx - ax, by - ay);
        if (!best || len > best.len) best = { a: c[i0], b: c[i], len };
        i0 = i;
      }
    }
  }
  return best;
}

// ═══════════════════════════════════════════════════════════════════════
export default function QasabMap({
  language = "ar",
  focus,
  origin,
  onClose,
  onAsk,
}: {
  language?: Language;
  focus?: string;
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
    map.createPane("qm-area").style.zIndex = "330";
    map.createPane("qm-roads").style.zIndex = "360";
    map.createPane("qm-route").style.zIndex = "420";
    const lp = map.createPane("qm-labels");
    lp.style.zIndex = "450";
    lp.style.pointerEvents = "none";
    mapRef.current = map;
    const layers = L_.current;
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
        setPlaces(withOsm(data.pois));
        setStatus("drawn");
      } else {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "qm-tiles" }).addTo(map);
        setStatus("tiles");
      }
      addSaltHalos(map, data);
    })();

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
    const pal = night ? ROAD.night : ROAD.day;
    const renderer = L.canvas({ pane: "qm-roads", padding: 0.5 });
    const z = map.getZoom();
    const layers = L_.current;
    const order = [...data.roads].sort((a, b) => b.k - a.k); // streets under the main roads
    const opts = (color: string, weight: number) => ({ renderer, color, weight, opacity: 1, lineCap: "round" as const, lineJoin: "round" as const, interactive: false, smoothFactor: 0.6 });
    for (const r of order) layers.edges.push([L.polyline(r.c, opts(pal.edge[r.k], edgeW(r.k, z))).addTo(map), r.k]);
    for (const r of order) layers.fills.push([L.polyline(r.c, opts(pal.fill[r.k], roadW(r.k, z))).addTo(map), r.k]);
    (renderer as unknown as { _container?: HTMLElement })._container?.classList.add("qm-fade-in");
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
      const want = !mini && (id === selId || (p.featured ? z >= 12.5 : z >= 16.25) || (filterRef.current !== "all" && z >= 15));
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
        setTimeout(() => select(f), 500);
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
    id = navigator.geolocation.watchPosition(onFix, onFail, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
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
    if (p && p.heading != null && !Number.isNaN(p.heading) && (p.speed || 0) > 1.2) return p.heading;
    if (compassRef.current != null) return compassRef.current;
    const r = routeRef.current;
    if (r && p && r.line.length > 1) {
      // No compass: point the arrow along the road ahead
      let best = 0, bd = Infinity;
      for (let i = 0; i < r.line.length; i++) {
        const d = meters(p, { lat: r.line[i][0], lng: r.line[i][1] });
        if (d < bd) ((bd = d), (best = i));
      }
      const nxt = r.line[Math.min(best + 1, r.line.length - 1)];
      return bearing([p.lat, p.lng], nxt);
    }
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

  // Draw / move the blue dot, glide it between fixes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pos) return;
    const layers = L_.current;
    if (!layers.me) {
      layers.me = L.marker([pos.lat, pos.lng], {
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
      cancelAnimationFrame(meAnimRef.current);
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 800);
        const e = k * (2 - k);
        layers.me?.setLatLng([from.lat + (pos.lat - from.lat) * e, from.lng + (pos.lng - from.lng) * e]);
        if (k < 1) meAnimRef.current = requestAnimationFrame(step);
      };
      meAnimRef.current = requestAnimationFrame(step);
    }
    if (pos.acc > 25 && pos.acc < 3000) {
      if (!layers.acc) layers.acc = L.circle([pos.lat, pos.lng], { radius: pos.acc, renderer: layers.area, className: "qm-acc", interactive: false }).addTo(map);
      else layers.acc.setLatLng([pos.lat, pos.lng]).setRadius(pos.acc);
    } else if (layers.acc) {
      layers.acc.remove();
      layers.acc = undefined;
    }
    turnMe();

    // waiting to start a route?
    if (pendingRef.current) {
      const p = pendingRef.current;
      pendingRef.current = null;
      void startRoute(p);
      return;
    }
    const r = routeRef.current;
    if (!r) return;
    const here: LL = [pos.lat, pos.lng];
    // arrived?
    if (meters(pos, r.place) <= (r.place.radius || 40) + Math.min(pos.acc, 40) * 0.5) {
      arrive(r.place);
      return;
    }
    // left the line → a new route (at most every 12 s)
    let off = Infinity, idx = 0;
    for (let i = 0; i < r.line.length - 1; i++) {
      const d = distToSeg(here, r.line[i], r.line[i + 1]);
      if (d < off) ((off = d), (idx = i));
    }
    if (off > 50 + Math.min(pos.acc, 60) && Date.now() - lastFetchRef.current > 12000) {
      void startRoute(r.place, r.mode, true);
      return;
    }
    let left = meters(pos, { lat: r.line[idx + 1]?.[0] ?? r.place.lat, lng: r.line[idx + 1]?.[1] ?? r.place.lng });
    for (let i = idx + 1; i < r.line.length - 1; i++) left += meters({ lat: r.line[i][0], lng: r.line[i][1] }, { lat: r.line[i + 1][0], lng: r.line[i + 1][1] });
    setRoute((cur) => (cur ? { ...cur, left, eta: cur.dist > 0 ? (cur.dur * left) / cur.dist : cur.eta } : cur));
    if (followRef.current) map.panTo(here, { animate: true, duration: 0.8 });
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
    const addFlow = () => {
      if (!L_.current.route.includes(main)) return;
      const flow = L.polyline(line, { ...base, color: "#fff7ec", weight: 2.6, opacity: 0.95, dashArray: "1 13", className: "qm-route-flow" }).addTo(map);
      L_.current.route.push(flow);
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
    let dist = far, dur = far / (mode === "car" ? 8 : 1.3), approx = false;
    try {
      const r = await fetchT(`${ROUTER(mode)}/${me.lng},${me.lat};${p.lng},${p.lat}?overview=full&geometries=geojson`, {}, 15000);
      const d = await r.json();
      const rt = d?.routes?.[0];
      if (!rt) throw new Error("no route");
      line = rt.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as LL);
      dist = rt.distance;
      dur = rt.duration;
    } catch {
      line = [[me.lat, me.lng], [p.lat, p.lng]];
      approx = true;
    }
    if (line.length && meters({ lat: line[line.length - 1][0], lng: line[line.length - 1][1] }, p) > 15) line.push([p.lat, p.lng]);
    if (line.length && meters({ lat: line[0][0], lng: line[0][1] }, me) > 10) line.unshift([me.lat, me.lng]);
    setRouting(false);
    const state: RouteState = { place: p, mode, line, dist, dur, approx, left: dist, eta: dur };
    routeRef.current = state;
    setRoute(state);
    drawRoute(line, p, !silent);
    turnMe();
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
    stopRoute();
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

      <div className="qm-chips" role="toolbar" aria-label={en ? "Show" : "اعرض"}>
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
          onGo={() => void startRoute(sel)}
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
              className="qm-mode"
              onClick={() => openNavigation({ lat: route.place.lat, lng: route.place.lng, name: en ? route.place.nameEn : route.place.name })}
              title={en ? "Turn-by-turn with voice" : "خطوة بخطوة بالصوت"}
            >
              <Volume2 className="qm-i" />
              {en ? "Voice" : "بالصوت"}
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
                  <img src={ph.src} alt={en ? ph.capEn : ph.cap} loading={i < 2 ? "eager" : "lazy"} />
                  <span>{en ? ph.capEn : ph.cap}</span>
                </figure>
              ))}
            </div>
            <div className="qm-credit">
              <Camera className="qm-i" style={{ width: 12, height: 12 }} />
              {en ? "Visitors' photos from Google Maps" : "صور الزوار من خرائط قوقل"}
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
