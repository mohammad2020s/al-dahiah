// Turn-by-turn guidance inside «خريطة القصب», spoken in the Dahiah's own voice (owner, 29 Nov:
// «اضف صوت الداهية يوجهك للطريق داخل الخريطه مثل قوقل ماب»). The phrases are short and mostly the
// same from one trip to the next («بعد ميتين متر، لف يمين»), so the server keeps each one's audio
// once (/api/nav-speak) and the next visitor hears it at once.
import type { LL, Mode } from "./qasabMapCore";

export type NavStep = {
  type: string;
  modifier?: string;
  exit?: number;
  name: string;
  location: LL;
  /** index of the route-line point nearest the manoeuvre */
  idx: number;
};

/** OSRM steps → the manoeuvres worth announcing, each tied to its place on the line */
export function parseSteps(osrmSteps: any[], line: LL[], cum: number[]): NavStep[] {
  const out: NavStep[] = [];
  let from = 0;
  for (const s of osrmSteps || []) {
    const loc = s?.maneuver?.location;
    if (!Array.isArray(loc)) continue;
    const ll: LL = [loc[1], loc[0]];
    // nearest line point at or after the previous one
    let best = from, bd = Infinity;
    for (let i = from; i < line.length; i++) {
      const d = Math.abs(line[i][0] - ll[0]) + Math.abs(line[i][1] - ll[1]);
      if (d < bd) ((bd = d), (best = i));
      if (cum[i] - cum[from] > 3000 && bd < 1e-4) break;
    }
    from = best;
    const type = String(s.maneuver.type || "");
    const modifier = s.maneuver.modifier ? String(s.maneuver.modifier) : undefined;
    if (type === "depart" || type === "arrive") continue;
    // «كمّل على طول» and a street changing its name are not worth a word
    if ((type === "new name" || type === "continue") && (!modifier || modifier === "straight")) continue;
    out.push({ type, modifier, exit: s.maneuver.exit, name: String(s.name || "").slice(0, 40), location: ll, idx: best });
  }
  return out;
}

export const cumulative = (line: LL[]) => {
  const KX = 111320 * Math.cos((25.28 * Math.PI) / 180);
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    const dx = (line[i][1] - line[i - 1][1]) * KX, dy = (line[i][0] - line[i - 1][0]) * 110540;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  return cum;
};

const ORD_AR = ["", "الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"];
const ORD_EN = ["", "first", "second", "third", "fourth", "fifth", "sixth"];

/** What to do at a manoeuvre, Najdi style («لف يمين على طريق الملك عبدالعزيز») */
export function phrase(s: NavStep, en: boolean, withName = true): string {
  const m = s.modifier || "straight";
  const on = withName && s.name ? (en ? ` onto ${s.name}` : ` على ${s.name}`) : "";
  const side = (l: string, r: string) => (/left/.test(m) ? l : r);
  if (/roundabout|rotary/.test(s.type)) {
    if (s.type.startsWith("exit")) return en ? `Leave the roundabout${on}` : `اطلع من الدوّار${on}`;
    const n = s.exit && s.exit <= 6 ? s.exit : 0;
    return en
      ? n ? `At the roundabout, take the ${ORD_EN[n]} exit${on}` : `Go through the roundabout${on}`
      : n ? `عند الدوّار، اطلع من المخرج ${ORD_AR[n]}${on}` : `ادخل الدوّار${on}`;
  }
  if (m === "uturn") return en ? "Make a U-turn" : "ارجع لفّة يو";
  if (s.type === "fork") return en ? `Keep ${side("left", "right")} at the fork${on}` : `عند التفرّع خلّك ${side("يسار", "يمين")}${on}`;
  if (s.type === "end of road") return en ? `At the end of the road, turn ${side("left", "right")}${on}` : `في آخر الطريق لف ${side("يسار", "يمين")}${on}`;
  if (s.type === "merge" || s.type === "on ramp") return en ? `Merge ${side("left", "right")}${on}` : `ادخل ${side("يسار", "يمين")}${on}`;
  if (s.type === "off ramp") return en ? `Take the exit ${side("left", "right")}${on}` : `اطلع من المخرج ${side("يسار", "يمين")}${on}`;
  if (/slight/.test(m)) return en ? `Bear ${side("left", "right")}${on}` : `خلّك ${side("يسار", "يمين")} شوي${on}`;
  if (/sharp/.test(m)) return en ? `Turn sharp ${side("left", "right")}${on}` : `لف ${side("يسار", "يمين")} لفّة قوية${on}`;
  if (m === "left" || m === "right") return en ? `Turn ${m}${on}` : `لف ${side("يسار", "يمين")}${on}`;
  return en ? `Continue straight${on}` : `كمّل على طول${on}`;
}

/** The distance as people say it, rounded to the nearest of a few steps (so it's true when said,
 * and the same phrase, with its sound, comes back on other trips) */
const DIST: [number, string, string][] = [
  [50, "خمسين متر", "50 metres"],
  [100, "مية متر", "100 metres"],
  [150, "مية وخمسين متر", "150 metres"],
  [200, "ميتين متر", "200 metres"],
  [250, "ميتين وخمسين متر", "250 metres"],
  [300, "ثلاث مية متر", "300 metres"],
  [400, "أربع مية متر", "400 metres"],
  [500, "نص كيلو", "half a kilometre"],
  [700, "سبع مية متر", "700 metres"],
  [1000, "كيلو", "one kilometre"],
  [1500, "كيلو ونص", "one and a half kilometres"],
  [2000, "كيلوين", "two kilometres"],
];
export function spokenDistance(m: number, en: boolean): { at: number; text: string } {
  let pick = DIST[0];
  for (const st of DIST) if (Math.abs(st[0] - m) < Math.abs(pick[0] - m)) pick = st;
  return { at: pick[0], text: en ? pick[2] : pick[1] };
}

/** When to speak about a manoeuvre: early with the distance (between minFar and far), then right at it */
export const announceAt = (mode: Mode) => (mode === "car" ? { far: 300, minFar: 90, near: 45 } : { far: 70, minFar: 30, near: 14 });

export const LINES = {
  start: (en: boolean) => (en ? "Let's go! I'll tell you when to turn." : "يلا نمشي! كمّل، وأنا أعلّمك متى تلف."),
  reroute: (en: boolean) => (en ? "New route." : "عدّلت لك الطريق."),
  arrive: (name: string, en: boolean) => (en ? `You've arrived at ${name}. Enjoy!` : `وصلت ${name}! حيّاك الله.`),
  far: (s: NavStep, dist: string, en: boolean) => (en ? `In ${dist}, ${phrase(s, en).replace(/^./, (c) => c.toLowerCase())}` : `بعد ${dist}، ${phrase(s, en)}`),
  near: (s: NavStep, en: boolean) => (en ? `${phrase(s, en, false)} now` : `الحين ${phrase(s, en, false)}`),
};

// ── the voice ──
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
// One player for the whole page, unlocked by the tap that opened the map or asked for the way
let shared: HTMLAudioElement | null = null;
export function unlockNavAudio() {
  try {
    shared ||= new Audio();
    shared.src = SILENT;
    void shared.play().catch(() => {});
  } catch {
    /* no audio */
  }
}
export class NavVoice {
  private get el() {
    return shared;
  }
  private set el(v: HTMLAudioElement | null) {
    shared = v;
  }
  private cache = new Map<string, Promise<string | null>>();
  private queue: { text: string; until: number }[] = [];
  private busy = false;
  muted = false;
  constructor(private en: boolean) {}

  /** Call inside a tap: phones only let a page play sound it started from a tap */
  unlock() {
    unlockNavAudio();
  }

  /** Fetch a phrase's audio ahead of time */
  prefetch(text: string) {
    if (!text || this.cache.has(text)) return;
    const p = fetch("/api/nav-speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d?.audio ? `data:${d.mimeType || "audio/wav"};base64,${d.audio}` : null))
      .catch(() => null);
    this.cache.set(text, p);
    void p.then((v) => {
      if (!v) this.cache.delete(text); // try again next time
    });
  }

  /** ttl: if the sound isn't ready within this many ms, skip it (its distance would no longer be true) */
  say(text: string, ttl = 6000) {
    if (this.muted || !text) return;
    this.prefetch(text);
    // only the newest instruction matters: drop anything still waiting
    this.queue = [{ text, until: Date.now() + ttl }];
    void this.pump();
  }

  private async pump() {
    if (this.busy) return;
    const item = this.queue.shift();
    if (!item) return;
    const { text, until } = item;
    this.busy = true;
    try {
      const wait = Math.max(0, until - Date.now());
      const url = await Promise.race([this.cache.get(text) || Promise.resolve(null), new Promise<null>((r) => setTimeout(() => r(null), wait))]);
      if (this.muted || this.queue.length) return; // a newer instruction came in meanwhile
      if (url) await this.play(url);
      else if (Date.now() <= until) this.browserVoice(text);
    } finally {
      this.busy = false;
      if (this.queue.length) void this.pump();
    }
  }

  private play(url: string) {
    return new Promise<void>((resolve) => {
      try {
        this.el ||= new Audio();
        const el = this.el;
        el.onended = el.onerror = () => resolve();
        el.src = url;
        el.play().catch(() => resolve());
        setTimeout(resolve, 12000);
      } catch {
        resolve();
      }
    });
  }

  private browserVoice(text: string) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.en ? "en-US" : "ar-SA";
      window.speechSynthesis?.cancel();
      window.speechSynthesis?.speak(u);
    } catch {
      /* no voice at all */
    }
  }

  stop() {
    this.queue = [];
    try {
      this.el?.pause();
      window.speechSynthesis?.cancel();
    } catch {
      /* ignore */
    }
  }
}
