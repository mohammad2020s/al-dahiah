import React from "react";
import { ChevronLeft, ChevronRight, Map as MapIcon } from "lucide-react";
import type { Language } from "../i18n";
import { openQasabMap } from "./qasabMapOpen";
import "./qasabMapButton.css";

// The way into «خريطة القصب»: a clear banner under the header (owner: «اجعل زر الخريطة واضح»)
export function QasabMapBanner({ language = "ar" }: { language?: Language }) {
  const en = language === "en";
  const Arrow = en ? ChevronRight : ChevronLeft;
  return (
    <button type="button" className="qmb" dir={en ? "ltr" : "rtl"} onClick={(e) => openQasabMap({}, e)} aria-label={en ? "Open the Al-Qasab map" : "افتح خريطة القصب"}>
      <MiniMap />
      <span className="qmb-text">
        <span className="qmb-title">
          {en ? "Al-Qasab map" : "خريطة القصب"}
          <em>{en ? "New" : "جديد"}</em>
        </span>
        <span className="qmb-sub">{en ? "Salt pans, cafés, fuel stations — and the way there" : "الممالح والقهاوي والمحطات، ونوصّلك لها"}</span>
      </span>
      <span className="qmb-go">
        <MapIcon className="qmb-i" />
        <span>{en ? "Open" : "افتح"}</span>
        <Arrow className="qmb-i qmb-arrow" />
      </span>
    </button>
  );
}

/** A small map button for the header */
export function QasabMapHeaderButton({ language = "ar" }: { language?: Language }) {
  const en = language === "en";
  return (
    <button type="button" className="qmb-head" onClick={(e) => openQasabMap({}, e)} title={en ? "Al-Qasab map" : "خريطة القصب"}>
      <MapIcon className="qmb-i" />
      <span>{en ? "Map" : "الخريطة"}</span>
    </button>
  );
}

function MiniMap() {
  return (
    <svg className="qmb-mini" viewBox="0 0 72 60" aria-hidden="true">
      <rect width="72" height="60" rx="14" fill="#efe3d3" />
      <path className="qmb-salt" d="M40 38c6-4 16-3 22 1 4 3 3 9-3 11-7 3-18 2-22-3-2-3-1-7 3-9z" />
      <g fill="none" strokeLinecap="round">
        <path className="qmb-road qmb-r1" d="M-2 22 C 18 20, 30 26, 74 18" stroke="#c99263" strokeWidth="6" />
        <path className="qmb-road qmb-r1" d="M-2 22 C 18 20, 30 26, 74 18" stroke="#f7d3a6" strokeWidth="3.6" />
        <path className="qmb-road qmb-r2" d="M26 -2 C 24 18, 30 36, 22 62" stroke="#d8bd9b" strokeWidth="4" />
        <path className="qmb-road qmb-r2" d="M26 -2 C 24 18, 30 36, 22 62" stroke="#fffaf2" strokeWidth="2.2" />
        <path className="qmb-route" d="M18 50 C 26 40, 34 34, 50 42" stroke="#e0773f" strokeWidth="2.6" strokeDasharray="1 5" />
      </g>
      <g className="qmb-pin qmb-p1">
        <path d="M50 30c-4 0-6.5 2.8-6.5 6 0 4.4 6.5 9.5 6.5 9.5s6.5-5.1 6.5-9.5c0-3.2-2.5-6-6.5-6z" fill="#2f7f8c" stroke="#fff" strokeWidth="1.6" />
        <circle cx="50" cy="36" r="2.2" fill="#fff" />
      </g>
      <g className="qmb-pin qmb-p2">
        <path d="M38 8c-3.4 0-5.5 2.4-5.5 5.1 0 3.7 5.5 8 5.5 8s5.5-4.3 5.5-8C43.5 10.4 41.4 8 38 8z" fill="#8c4229" stroke="#fff" strokeWidth="1.5" />
        <circle cx="38" cy="13" r="1.8" fill="#fff" />
      </g>
      <circle className="qmb-me-pulse" cx="18" cy="50" r="7" fill="#1a73e8" />
      <circle cx="18" cy="50" r="3.6" fill="#1a73e8" stroke="#fff" strokeWidth="1.6" />
    </svg>
  );
}
