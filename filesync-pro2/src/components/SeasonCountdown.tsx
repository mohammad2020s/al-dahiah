import React, { useEffect, useState } from "react";
import { CalendarDays, PartyPopper, Ticket, Heart, Star, Images, Bell } from "lucide-react";
import { seasonOver } from "../season";
import { openSurvey } from "./SeasonSurvey";
import type { Language } from "../i18n";

// The 4th Al-Qasab Salt Season (official poster): 19–28 November 2026, daily 4:00–11:00 pm,
// free entry with a registration ticket. Countdown to the start of 19 Nov (Riyadh time UTC+3).
const SEASON_START = Date.UTC(2026, 10, 18, 21, 0, 0);
// "It's on now" card until the end of 28 November (10 days)
const SEASON_SHOW_LIVE_MS = 10 * 24 * 3600 * 1000;
export const TICKETS_URL = "https://qasab-tickets.pages.dev";

function TicketLink({ isEn }: { isEn: boolean }) {
  return (
    <a
      href={TICKETS_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="relative mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#b04e2c] bg-white px-3 py-2 text-xs font-bold text-[#b04e2c] hover:bg-[#f2e9dd] active:scale-[0.98] transition"
    >
      <Ticket className="size-4" />
      {isEn ? "Get your free ticket" : "سجّل واحصل على تذكرتك المجانية"}
    </a>
  );
}

function split(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

export function SeasonCountdown({ language = "ar", onAsk }: { language?: Language; onAsk: (q: string) => void }) {
  const isEn = language === "en";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const left = SEASON_START - now;
  if (seasonOver(now) || left < -SEASON_SHOW_LIVE_MS) {
    // After 28 Nov: «the season has ended» (owner, 29 Nov)
    return (
      <div dir={isEn ? "ltr" : "rtl"} className="card-contour sc-card relative overflow-hidden rounded-[1.7rem] border border-[#e0c9b3] bg-gradient-to-br from-[#fbf1ea] to-white p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold text-[#6a3420]">
          <Heart className="size-5 text-[#a5492a]" />
          {isEn ? "The 4th Al-Qasab Salt Season has ended" : "انتهى موسم ملح القصب الرابع"}
        </div>
        <p className="mt-1.5 text-xs leading-6 text-[#6f5446]">
          {isEn
            ? "19–28 November 2026. Thank you to everyone who visited! Al-Qasab is still open all year: the salt pans, the Sabkha and the old town."
            : "من ١٩ إلى ٢٨ نوفمبر ٢٠٢٦. شكراً لكل اللي زارونا! والقصب نفسها مفتوحة طول السنة: المملحة والصبخة والبلدة القديمة."}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            onClick={() => onAsk(isEn ? "What was at the 4th Salt Season?" : "وش كان في موسم ملح القصب الرابع؟")}
            className="rounded-xl bg-[#a5492a] px-3 py-2 text-xs font-bold text-white hover:bg-[#86391f] active:scale-[0.98] transition"
          >
            {isEn ? "What was on?" : "وش كان في الموسم؟"}
          </button>
          <button
            onClick={openSurvey}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#b04e2c] bg-white px-3 py-2 text-xs font-bold text-[#b04e2c] hover:bg-[#f2e9dd] active:scale-[0.98] transition"
          >
            <Star className="size-4 fill-[#e0a03a] text-[#e0a03a]" />
            {isEn ? "Rate the season" : "قيّم الموسم"}
          </button>
          <a
            href="/memories"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#3f2a22] px-3 py-2 text-xs font-bold text-white hover:bg-[#2a1a14] active:scale-[0.98] transition"
          >
            <Images className="size-4" />
            {isEn ? "Memories of all seasons" : "ذكريات المواسم"}
          </a>
          <a
            href="https://x.com/intent/follow?screen_name=QASABSALTSEASON"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#b04e2c] bg-white px-3 py-2 text-xs font-bold text-[#b04e2c] hover:bg-[#f2e9dd] active:scale-[0.98] transition"
          >
            <Bell className="size-4" />
            {isEn ? "Remind me next season" : "ذكّرني بالموسم الجاي"}
          </a>
        </div>
      </div>
    );
  }

  const num = (n: number) => new Intl.NumberFormat(isEn ? "en" : "ar-SA-u-nu-arab", { minimumIntegerDigits: 2 }).format(n);

  if (left <= 0) {
    return (
      <div className="card-contour sc-card relative overflow-hidden rounded-[1.7rem] border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold text-[#6a3420]">
          <PartyPopper className="size-5 text-amber-600" />
          {isEn ? "Al-Qasab Salt Season is on now!" : "موسم ملح القْصَب انطلق، حيّاكم!"}
        </div>
        <button
          onClick={() => onAsk(isEn ? "What's on at the Salt Season?" : "وش فعاليات موسم الملح؟")}
          className="mt-3 w-full rounded-xl bg-[#a5492a] px-3 py-2 text-xs font-bold text-white hover:bg-[#86391f] active:scale-[0.98] transition"
        >
          {isEn ? "What's on?" : "وش فيه بالموسم؟"}
        </button>
        <p className="mt-2 text-center text-[11px] font-medium text-[#85695a]">
          {isEn ? "Daily 4:00–11:00 pm until 28 November · free entry" : "يومياً من ٤ العصر إلى ١١ الليل حتى ٢٨ نوفمبر، والدخول مجاني"}
        </p>
        <TicketLink isEn={isEn} />
      </div>
    );
  }

  const { days, hours, minutes, seconds } = split(left);
  const units: [number, string, string][] = [
    [days, "يوم", "days"],
    [hours, "ساعة", "hours"],
    [minutes, "دقيقة", "min"],
    [seconds, "ثانية", "sec"],
  ];

  return (
    <div className="card-contour sc-card relative overflow-hidden rounded-[1.7rem] border border-[#e4d0ba] bg-white p-4 shadow-sm">
      {/* Salt crystals drifting in the background */}
      <div className="sc-salt pointer-events-none absolute inset-0" aria-hidden="true" />
      {/* Contour pattern from the «ملح القصب» brand identity */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-2 bg-cover bg-center"
        style={{ backgroundImage: "url(/images/salt-season-pattern.jpg)" }}
        aria-hidden="true"
      />
      <div className="relative flex items-center justify-between gap-3">
        <div>
          <span className="flex items-center gap-1.5 text-xs font-bold text-[#3f2a22]">
            <CalendarDays className="size-4 text-[#b04e2c]" />
            {isEn ? "Salt Season countdown" : "باقي على موسم ملح القْصَب"}
          </span>
          <span className="mt-1 inline-block rounded-full border border-[#e4d0ba] bg-[#f2e9dd] px-2 py-0.5 text-[11px] font-bold text-[#b04e2c]">
            {isEn ? "4th edition · official" : "النسخة الرابعة · رسمي"}
          </span>
        </div>
        <img src="/images/salt-season-logo.png" alt={isEn ? "Malh Al-Qasab logo" : "شعار ملح القصب"} className="h-14 w-auto shrink-0" />
      </div>
      <div className="relative mt-3 grid grid-cols-4 gap-1.5" dir={isEn ? "ltr" : "rtl"}>
        {units.map(([value, ar, en]) => (
          <div key={en} className="rounded-2xl bg-gradient-to-b from-[#b2664d] to-[#7c3720] px-1 py-2 text-center text-white shadow-sm">
            <span key={value} className="sc-tick block text-xl font-bold leading-none tabular-nums">{num(value)}</span>
            <span className="mt-1 block text-[11px] text-white/80">{isEn ? en : ar}</span>
          </div>
        ))}
      </div>
      <p className="relative mt-2.5 text-center text-[11px] font-medium text-[#85695a]">
        {isEn ? `19–28 November 2026 · daily 4:00–11:00 pm · free entry` : `من ١٩ إلى ٢٨ نوفمبر ٢٠٢٦، يومياً ٤ العصر إلى ١١ الليل، والدخول مجاني`}
      </p>
      <TicketLink isEn={isEn} />
    </div>
  );
}
