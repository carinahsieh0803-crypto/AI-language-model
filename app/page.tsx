"use client";

import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { isGroupScheduleShortcut } from "@/lib/ai-scheduling";
import { createRiriMcpServer } from "@/lib/mcp/tools";
import { InProcessMcpTransport, McpClient } from "@/lib/mcp/client";
import type { McpExecutionRecord } from "@/lib/mcp/types";
import { runButlerWithMcp } from "@/lib/ai-butler-agent";
import {
  createDefaultPersonaStore,
  DEFAULT_AI_PERSONA,
  DEFAULT_SAVED_PERSONA,
  deleteSavedPersona,
  loadPersonaStore,
  savePersonaStore,
  TONE_LABELS,
  upsertSavedPersona,
  type AiPersona,
  type PersonaStore,
  type PersonaTone,
  type SavedAiPersona,
} from "@/lib/ai-persona";
import { PLAN_MODE_LABELS, type PlanMode, type StudySession } from "@/lib/study-plan";
import { PERIOD_GUIDE, planFromMessage } from "@/lib/ai-butler";
import { buildInviteLink, clearPendingInvite, getPendingInvite } from "@/lib/invite";
import { hasTimeConflict, isPastSchedule, isValidTimeRange, type TimeRange } from "@/lib/schedules";
import { MAX_GROUP_NAME_LENGTH, validateGroupName } from "@/lib/groups";
import { LogoutButton } from "@/components/common/logout-button";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { CommonAvailabilityMatrix } from "@/components/features/groups/common-availability-matrix";
import { DeleteGroupButton } from "@/components/features/groups/delete-group-button";
import { McpExecutionCardList } from "@/components/features/ai-assistant/mcp-tool-cards";
import {
  getCalendarDates,
  getDateKey,
  parseDateKey,
  shiftCalendarDate,
  type CalendarView,
} from "@/lib/calendar";

type Category = {
  id: string;
  name: string;
  color: string;
  softColor: string;
};

type ScheduleItem = {
  id: string;
  title: string;
  category: string;
  date: string;
  start: number;
  end: number;
  group?: boolean;
  groupId?: string;
  ownerId?: string;
  masked?: boolean;
};

type GroupMember = {
  id: string;
  name: string;
};

type GroupInfo = {
  id: string;
  name: string;
  members: GroupMember[];
};

type Proposal = Omit<ScheduleItem, "id"> & { locked?: boolean };
type ModalName = "event" | "category" | "group" | "rename-group" | "join" | "persona" | null;
type ButlerRequest = { text: string; rejected: { date: string; start: number; end: number }[] };
type AvailabilityQuery = {
  dateKeys: string[];
  durationHours: number;
  groupId: string | null;
  groupName: string | null;
  isGroupQuery: boolean;
  periodLabel: string;
};

const initialCategories: Category[] = [
  { id: "study", name: "學習", color: "#82a99a", softColor: "#eaf2ee" },
  { id: "work", name: "工作", color: "#beb9a8", softColor: "#f2f1eb" },
  { id: "fun", name: "娛樂", color: "#8ba7b7", softColor: "#edf2f5" },
];

type SeedScheduleItem = Omit<ScheduleItem, "date"> & { weekday: number };

const initialItems: SeedScheduleItem[] = [
  { id: "s1", title: "晨間閱讀", category: "學習", weekday: 0, start: 9, end: 10 },
  { id: "s2", title: "產品週會", category: "工作", weekday: 0, start: 11, end: 12.5 },
  { id: "s3", title: "整理本週待辦", category: "工作", weekday: 1, start: 10, end: 11 },
  { id: "s4", title: "線上課程：設計思考", category: "學習", weekday: 1, start: 13, end: 14.5 },
  { id: "s5", title: "專案進度討論", category: "工作", weekday: 2, start: 9, end: 10 },
  { id: "s6", title: "午餐與散步", category: "娛樂", weekday: 2, start: 12, end: 13 },
  { id: "s7", title: "閱讀時間", category: "學習", weekday: 3, start: 14, end: 15 },
  { id: "s8", title: "瑜伽課", category: "運動", weekday: 4, start: 17, end: 18 },
  { id: "g1", title: "設計小組例會", category: "小組行程", weekday: 1, start: 16, end: 17, group: true, groupId: "design" },
  { id: "g2", title: "週末咖啡聚會", category: "小組行程", weekday: 4, start: 15, end: 16, group: true, groupId: "weekend" },
  { id: "b1", title: "忙碌中", category: "忙碌中", weekday: 0, start: 14, end: 16, masked: true, groupId: "weekend", ownerId: "member-1" },
  { id: "b2", title: "忙碌中", category: "忙碌中", weekday: 2, start: 15, end: 16.5, masked: true, groupId: "design", ownerId: "member-3" },
  { id: "b3", title: "忙碌中", category: "忙碌中", weekday: 3, start: 10, end: 12, masked: true, groupId: "weekend", ownerId: "member-2" },
];

const weekdays = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
const DAY_START = 6;
const HOUR_HEIGHT = 66;
const hours = Array.from({ length: 24 - DAY_START }, (_, index) => index + DAY_START);
type PaletteScheme = "pink" | "blue";
const categoryPalette = ["#6c9f91", "#82a99a", "#8ba7b7", "#a5b5aa", "#beb9a8", "#c8b39d", "#a9a7b5"];
const pinkMemberPalette = ["#84a5d7", "#95a3da", "#a89fda", "#ba9fd5", "#cd9fcb", "#dba0c2", "#e5afc5"];

function getPaletteScheme(): PaletteScheme {
  return document.documentElement.getAttribute("data-palette") === "blue" ? "blue" : "pink";
}

function getServerPaletteScheme(): PaletteScheme {
  return "pink";
}

function subscribeToPaletteScheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-palette"] });
  return () => observer.disconnect();
}

/* 各學院的螢光色（與 globals.css 的 --neon-1 … --neon-7 相同），
   直接寫在這裡，讓選色圓點和類別小點不依賴 CSS 也一定看得到顏色 */
type House = "gryffindor" | "ravenclaw" | "hufflepuff" | "slytherin";
const NEON_PALETTES: Record<House, string[]> = {
  gryffindor: ["#ffc83d", "#ff5a3c", "#ff4fa3", "#ff9a1f", "#fff36b", "#ff7cf2", "#6bf0ff"],
  ravenclaw: ["#4fd8ff", "#ffc77a", "#8a8dff", "#3dffe0", "#c68bff", "#a8f0ff", "#ff8fd0"],
  hufflepuff: ["#ffe14a", "#ffb03a", "#b8ff57", "#ff8a4c", "#fff6a8", "#7dffb3", "#ff9ec7"],
  slytherin: ["#3dff8a", "#dfe9ff", "#00ffc8", "#b0ff3a", "#7cefff", "#c7b5ff", "#fff27a"],
};

function getHouse(): House {
  const root = document.documentElement;
  const dark = root.getAttribute("data-theme") === "dark";
  const blue = root.getAttribute("data-palette") === "blue";
  if (dark) return blue ? "slytherin" : "hufflepuff";
  return blue ? "ravenclaw" : "gryffindor";
}

function getServerHouse(): House {
  return "gryffindor";
}

function subscribeToHouse(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
  return () => observer.disconnect();
}

function Icon({
  name,
  size = 18,
}: {
  name: "calendar" | "users" | "settings" | "plus" | "chevron" | "sparkles" | "check" | "close" | "clock" | "search" | "bell" | "arrow" | "dots" | "filter" | "copy" | "sun" | "menu" | "door" | "pencil";
  size?: number;
}) {
  const paths: Record<typeof name, ReactNode> = {
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 11h18" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    sparkles: <><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" /><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z" /><path d="m5 15 .7 1.3L7 17l-1.3.7L5 19l-.7-1.3L3 17l1.3-.7L5 15Z" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    dots: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    filter: <><path d="M4 6h16M7 12h10M10 18h4" /></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    pencil: <><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></>,
    door: <><path d="M6 21V10a6 6 0 0 1 12 0v11" /><path d="M3.5 21h17" /><path d="M12 4.2v1.6M9.2 14h.01M12 8.5l.6 1.2 1.3.2-.95.9.25 1.3L12 11.5l-1.2.6.25-1.3-.95-.9 1.3-.2.6-1.2Z" /></>,
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function dateLabel(date: Date) {
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function weekdayLabel(date: Date) {
  return weekdays[(date.getDay() + 6) % 7];
}

function formatTime(hour: number) {
  const totalMinutes = Math.round(hour * 60);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}

function getSuggestedEventTimes(date: string, today: string, now = new Date()) {
  let startMinutes = 9 * 60;
  if (date === today) {
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    startMinutes = Math.max(startMinutes, Math.ceil(currentMinutes / 15) * 15);
  }
  startMinutes = Math.min(startMinutes, 23 * 60);
  const endMinutes = Math.min(startMinutes + 60, 23 * 60 + 59);
  return {
    start: `${String(Math.floor(startMinutes / 60)).padStart(2, "0")}:${String(startMinutes % 60).padStart(2, "0")}`,
    end: `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`,
  };
}

function timeToHours(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours + minutes / 60;
}

function timeToMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function createInitialItems(anchor: Date): ScheduleItem[] {
  const weekDates = getCalendarDates(anchor, "week");
  return initialItems.map(({ weekday, ...item }) => ({
    ...item,
    date: getDateKey(weekDates[weekday]),
  }));
}

const MAX_SAVED_MESSAGES = 100; // 一問一答成對保存，需為偶數

function chatStorageKey(userId: string) {
  return `butler-chat:${userId}`;
}

function readChatHistory(userId: string): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(chatStorageKey(userId)) ?? "[]");
    return Array.isArray(saved) && saved.every((entry) => typeof entry === "string") ? saved : [];
  } catch {
    return [];
  }
}

function hiddenStorageKey(userId: string) {
  return `hidden-group-events:${userId}`;
}

function readHiddenIds(userId: string): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(hiddenStorageKey(userId)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function lockedStorageKey(userId: string) {
  return `locked-study-events:${userId}`;
}

function readLockedIds(userId: string): string[] {
  if (!userId) return [];
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(lockedStorageKey(userId)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function getTodayKey() {
  return getDateKey(new Date());
}

function subscribeToClock(onChange: () => void) {
  const interval = window.setInterval(onChange, 60_000);
  return () => window.clearInterval(interval);
}

// 同一時段重疊的行程並排顯示
function layoutLanes(dayItems: ScheduleItem[]) {
  const result: { item: ScheduleItem; lane: number; lanes: number }[] = [];
  let cluster: { item: ScheduleItem; lane: number; lanes: number }[] = [];
  let laneEnds: number[] = [];
  const flush = () => {
    cluster.forEach((entry) => result.push({ ...entry, lanes: laneEnds.length }));
    cluster = [];
    laneEnds = [];
  };
  for (const item of [...dayItems].sort((left, right) => left.start - right.start)) {
    if (cluster.length && item.start >= Math.max(...laneEnds)) flush();
    const free = laneEnds.findIndex((end) => end <= item.start);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = item.end;
    cluster.push({ item, lane, lanes: 1 });
  }
  flush();
  return result;
}

function itemColor(item: ScheduleItem, categories: Category[], memberColors: Record<string, string> = {}) {
  if (item.masked) {
    const color = memberColors[item.ownerId ?? ""] ?? "#c2c0b7";
    return { color, softColor: `${color}33` };
  }
  if (item.group) return { color: "#dfc1bf", softColor: "#f8eff0" };
  return categories.find((category) => category.name === item.category) ?? {
    color: "#6bbd9f",
    softColor: "#eaf5ef",
  };
}

/* ---------- 螢光字色：每個學院 7 種亮色（定義在 globals.css 的 --neon-1 … --neon-7） ----------
   類別原本選的色票（categoryPalette 第 N 個）對應到目前學院的第 N 個螢光色，
   所以切換學院時同一類別會換成該學院的亮色，但不同類別仍保持不同顏色。 */
const NEON_SLOTS = 7;

function neonSlotForCategory(category: { name: string; color: string } | undefined, fallbackName: string) {
  const paletteIndex = category ? categoryPalette.indexOf(category.color.toLowerCase()) : -1;
  if (paletteIndex >= 0) return paletteIndex + 1;
  const seed = category?.name ?? fallbackName;
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % NEON_SLOTS) + 1;
}

const NEON_GROUP: Record<House, string> = {
  gryffindor: "#ffd86b",
  ravenclaw: "#ffc77a",
  hufflepuff: "#ffe14a",
  slytherin: "#dfe9ff",
};
const NEON_MUTED = "#b8ac8f";

/* 小組成員的螢光色：同樣跟學院配色協調，但刻意避開類別用的 7 種顏色 */
const MEMBER_NEON_PALETTES: Record<House, string[]> = {
  gryffindor: ["#ff2e63", "#ffb3c6", "#e8ff4a", "#ff6b00", "#c792ff", "#ffe0a3", "#4dffc3"],
  ravenclaw: ["#2f7bff", "#e0e8ff", "#ff5a7a", "#5effa0", "#ffde59", "#e8ff5a", "#ff9f6b"],
  hufflepuff: ["#ff6f61", "#e6ff6b", "#4dd9ff", "#ff5ce1", "#c9a6ff", "#3d8bff", "#ff4d88"],
  slytherin: ["#39b8ff", "#a0ffd0", "#e2ff8a", "#ff6bd6", "#ffb84d", "#8f7bff", "#ff5c7a"],
};

// 成員存的是原本色票的色碼，依它在色票中的位置換成目前學院的成員螢光色
function memberNeon(stored: string | undefined, house: House) {
  const palette = MEMBER_NEON_PALETTES[house];
  if (!stored) return palette[0];
  const value = stored.toLowerCase();
  let index = pinkMemberPalette.indexOf(value);
  if (index < 0) index = categoryPalette.indexOf(value);
  if (index < 0) {
    let hash = 0;
    for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    index = hash % palette.length;
  }
  return palette[index % palette.length];
}

// 回傳實際的螢光色色碼（不依賴 CSS 變數）
function neonColor(item: Pick<ScheduleItem, "category" | "group" | "masked">, categories: Category[], house: House) {
  if (item.masked) return NEON_MUTED;
  if (item.group) return NEON_GROUP[house];
  const category = categories.find((entry) => entry.name === item.category);
  return NEON_PALETTES[house][neonSlotForCategory(category, item.category) - 1];
}

// 行程卡片：iOS 風格的玻璃透明感（毛玻璃 + 淡淡類別色 + 上緣高光），不發光
function neonCardStyle(neon: string) {
  return {
    ["--neon" as string]: neon,
    color: `color-mix(in srgb, ${neon} 72%, #fff)`,
    border: "1px solid rgba(255, 255, 255, 0.16)",
    borderTopColor: "rgba(255, 255, 255, 0.34)",
    borderRadius: 12,
    background: `linear-gradient(160deg, rgba(255, 255, 255, 0.16) 0%, ${neon}1f 38%, ${neon}0d 100%)`,
    backdropFilter: "blur(16px) saturate(170%)",
    WebkitBackdropFilter: "blur(16px) saturate(170%)",
    boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 0 rgba(255, 255, 255, 0.05), inset 3px 0 0 ${neon}cc, 0 8px 24px rgba(0, 0, 0, 0.35)`,
    textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)",
    filter: "none",
  };
}

/* ---------- 魔法特效層：背景漂浮光點、旋轉魔法陣、點擊火花、魔杖游標光點 ---------- */
const MAGIC_MOTES = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  delay: -((index * 1.7) % 18),
  duration: 14 + ((index * 5) % 12),
  size: 2 + ((index * 3) % 4),
  slot: (index % NEON_SLOTS) + 1,
  sway: ((index * 13) % 40) - 20,
}));

function MagicLayer() {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) return;
    const finePointer = window.matchMedia("(pointer: fine)").matches;

    const spawn = (className: string, x: number, y: number, style: Record<string, string>, lifetime: number) => {
      const node = document.createElement("span");
      node.className = className;
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      Object.entries(style).forEach(([key, value]) => node.style.setProperty(key, value));
      layer.appendChild(node);
      window.setTimeout(() => node.remove(), lifetime);
    };

    const onPointerDown = (event: PointerEvent) => {
      const { clientX: x, clientY: y } = event;
      const target = event.target instanceof Element ? event.target : null;
      // 點到行程卡片時，用那張卡片的螢光色施法
      const card = target?.closest<HTMLElement>(".event-card, .month-event, .upcoming-item");
      const color = card ? getComputedStyle(card).getPropertyValue("--neon").trim() : "";
      const tint = color || "var(--neon-1)";
      spawn("magic-ring", x, y, { "--spark": tint }, 700);
      spawn("magic-ring magic-ring-late", x, y, { "--spark": tint }, 900);
      const count = 12;
      for (let index = 0; index < count; index += 1) {
        const angle = (Math.PI * 2 * index) / count + Math.random() * 0.4;
        const distance = 34 + Math.random() * 46;
        spawn("magic-spark", x, y, {
          "--dx": `${Math.cos(angle) * distance}px`,
          "--dy": `${Math.sin(angle) * distance}px`,
          "--spark": index % 3 === 0 ? "var(--neon-1)" : tint,
        }, 800);
      }
      if (card) {
        card.classList.remove("is-casting");
        void card.offsetWidth;
        card.classList.add("is-casting");
        window.setTimeout(() => card.classList.remove("is-casting"), 650);
      }
    };

    let lastTrail = 0;
    const onPointerMove = (event: PointerEvent) => {
      const now = performance.now();
      if (now - lastTrail < 45) return;
      lastTrail = now;
      spawn("magic-trail", event.clientX, event.clientY, {
        "--spark": `var(--neon-${(Math.floor(now / 90) % NEON_SLOTS) + 1})`,
        "--drift": `${(Math.random() - 0.5) * 18}px`,
      }, 900);
    };

    window.addEventListener("pointerdown", onPointerDown);
    if (finePointer) window.addEventListener("pointermove", onPointerMove);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return (
    <>
    <div className="magic-fx" ref={layerRef} aria-hidden="true" />
    <div className="magic-backdrop" aria-hidden="true">
      <svg className="magic-circle" viewBox="0 0 400 400">
        <circle cx="200" cy="200" r="190" />
        <circle cx="200" cy="200" r="172" strokeDasharray="2 9" />
        <circle cx="200" cy="200" r="120" />
        <polygon points="200,30 347,285 53,285" />
        <polygon points="200,370 53,115 347,115" />
        <circle cx="200" cy="200" r="58" strokeDasharray="14 6" />
        <text>
          <textPath href="#magic-rune-path" startOffset="0">
            ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ ᚷ ᚹ ᚺ ᚾ ᛁ ᛃ ᛇ ᛈ ᛉ ᛊ ᛏ ᛒ ᛖ ᛗ ᛚ ᛜ ᛞ ᛟ ✦ ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ ᚷ ᚹ ᚺ ᚾ ᛁ ᛃ ᛇ ᛈ ✦
          </textPath>
        </text>
        <defs>
          <path id="magic-rune-path" d="M200,19 a181,181 0 1,1 -0.1,0" />
        </defs>
      </svg>
      {MAGIC_MOTES.map((mote, index) => (
        <span
          key={index}
          className="magic-mote"
          style={{
            left: `${mote.left}%`,
            width: mote.size,
            height: mote.size,
            animationDelay: `${mote.delay}s`,
            animationDuration: `${mote.duration}s`,
            ["--spark" as string]: `var(--neon-${mote.slot})`,
            ["--sway" as string]: `${mote.sway}px`,
          }}
        />
      ))}
    </div>
    </>
  );
}

export default function Home() {
  const paletteScheme = useSyncExternalStore(subscribeToPaletteScheme, getPaletteScheme, getServerPaletteScheme);
  const house = useSyncExternalStore(subscribeToHouse, getHouse, getServerHouse);
  const neonColors = NEON_PALETTES[house];
  // 把目前學院的螢光色寫到 <html> 上，背景光點、點擊火花等 CSS 特效都讀得到
  useEffect(() => {
    const root = document.documentElement.style;
    NEON_PALETTES[house].forEach((color, index) => root.setProperty(`--neon-${index + 1}`, color));
    root.setProperty("--neon-group", NEON_GROUP[house]);
    root.setProperty("--neon-muted", NEON_MUTED);
    root.setProperty("--neon-circle", NEON_PALETTES[house][0]);
  }, [house]);
  // 中文介面：讓 CSS 的 html[lang^="zh"] 字體規則（霞鶩文楷 / 思源宋體）生效
  useEffect(() => { document.documentElement.lang = "zh-Hant"; }, []);
  const memberPalette = paletteScheme === "pink" ? pinkMemberPalette : categoryPalette;
  const [mode, setMode] = useState<"personal" | "group">("personal");
  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [activeGroupId, setActiveGroupId] = useState("weekend");
  const [calendarView, setCalendarView] = useState<CalendarView>("week");
  const [calendarAnchorKey, setCalendarAnchorKey] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [visibleCategories, setVisibleCategories] = useState<string[]>(initialCategories.map((item) => item.name).concat("運動"));
  const [userItems, setUserItems] = useState<ScheduleItem[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [profileName, setProfileName] = useState("使用者");
  const supabase = useMemo(() => createClient(), []);
  const [modal, setModal] = useState<ModalName>(null);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [proposal, setProposal] = useState<Proposal[] | null>(null);
  const [lastAvailabilityQuery, setLastAvailabilityQuery] = useState<AvailabilityQuery | null>(null);
  const [toast, setToast] = useState("");
  const [eventTitle, setEventTitle] = useState("");
  const [eventCategory, setEventCategory] = useState("學習");
  const [eventDay, setEventDay] = useState("");
  const [eventStart, setEventStart] = useState("09:00");
  const [eventEnd, setEventEnd] = useState("10:00");
  const [categoryName, setCategoryName] = useState("");
  const [categoryColor, setCategoryColor] = useState(categoryPalette[3]);
  const [groupName, setGroupName] = useState("");
  const [joinLink, setJoinLink] = useState("");
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState<ButlerRequest | null>(null);
  const [deleteCandidates, setDeleteCandidates] = useState<ScheduleItem[] | null>(null);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [otherBusy, setOtherBusy] = useState<ScheduleItem[]>([]);
  const [shareBusy, setShareBusy] = useState(false);
  const [chosenColors, setChosenColors] = useState<Record<string, string>>({});
  const [commonAvailabilityOpen, setCommonAvailabilityOpen] = useState(false);
  const [currentUserId, setCurrentUserId] = useState("");
  const [planMode, setPlanMode] = useState<PlanMode>("chill");
  const [personaStore, setPersonaStore] = useState<PersonaStore>(() => createDefaultPersonaStore());
  const [editingPersonaId, setEditingPersonaId] = useState<string | null>(null);
  const [personaDraft, setPersonaDraft] = useState<AiPersona>(DEFAULT_AI_PERSONA);
  const [renameGroupName, setRenameGroupName] = useState("");
  const persona = useMemo(
    () => personaStore.personas.find((p) => p.id === personaStore.activeId) ?? personaStore.personas[0] ?? DEFAULT_AI_PERSONA,
    [personaStore],
  );
  const [mcpRecords, setMcpRecords] = useState<McpExecutionRecord[]>([]);
  const [mcpTraceOpen, setMcpTraceOpen] = useState(true);
  const [lockedIds, setLockedIds] = useState<string[]>([]);
  const [quickForm, setQuickForm] = useState<"study" | "schedule" | "availability" | null>(null);
  const [availScope, setAvailScope] = useState<
    "this-week" | "next-week" | "today" | "tomorrow" | "this-month" | "next-month" | "this-year" | "next-year"
  >("this-week");
  const [availDuration, setAvailDuration] = useState(2);
  const [availPeriod, setAvailPeriod] = useState("不限");
  const [studySubject, setStudySubject] = useState("");
  const [studyExamDate, setStudyExamDate] = useState("");
  const [studyChapters, setStudyChapters] = useState("8");
  const [studySessionHours, setStudySessionHours] = useState(2);
  const [quickRows, setQuickRows] = useState<Array<{ title: string; date: string; period: string; duration: number }>>([
    { title: "", date: "", period: "下午", duration: 2 },
    { title: "", date: "", period: "晚上", duration: 1 },
  ]);
  const confirmedProposalSignatures = useRef(new Set<string>());

  // 在同一個分頁貼上邀請連結時，只有 # 後面改變，需要重新載入才會處理
  useEffect(() => {
    const onHashChange = () => { if (window.location.hash.includes("invite=")) window.location.reload(); };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadUserData() {
      setDataLoading(true);
      const pendingInvite = getPendingInvite();
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) {
        if (!cancelled) {
          setDataLoading(false);
          showToast("登入狀態失效，請重新登入");
          if (pendingInvite) window.location.assign("/login");
        }
        return;
      }
      const userId = authData.user.id;
      setCurrentUserId(userId);
      setHiddenIds(readHiddenIds(userId));
      setLockedIds(readLockedIds(userId));
      const loadedStore = loadPersonaStore(userId);
      const activeLoaded = loadedStore.personas.find((p) => p.id === loadedStore.activeId) ?? DEFAULT_SAVED_PERSONA;
      setPersonaStore(loadedStore);
      setEditingPersonaId(activeLoaded.id);
      setPersonaDraft({
        name: activeLoaded.name,
        tone: activeLoaded.tone,
        catchphrase: activeLoaded.catchphrase,
        strictness: activeLoaded.strictness,
      });
      const history = readChatHistory(userId);
      setMessages((current) => current.length ? current : history);
      const savedName = authData.user.user_metadata?.full_name;
      const displayName = typeof savedName === "string" && savedName.trim()
        ? savedName.trim()
        : authData.user.email?.split("@")[0] ?? "使用者";
      setProfileName(displayName);
      const defaults = [
        { owner_id: userId, name: "學習", color: "#82a99a", is_default: true },
        { owner_id: userId, name: "工作", color: "#beb9a8", is_default: true },
        { owner_id: userId, name: "娛樂", color: "#8ba7b7", is_default: true },
      ];
      let { data: categoryRows, error: categoryError } = await supabase
        .from("categories").select("id, name, color, is_default").eq("owner_id", userId).order("created_at");
      if (!categoryError && (!categoryRows || categoryRows.length === 0)) {
        const seeded = await supabase.from("categories").insert(defaults).select("id, name, color, is_default");
        categoryRows = seeded.data;
        categoryError = seeded.error;
        // 同時載入兩次時，另一次可能已經建立好預設類別
        if (seeded.error?.code === "23505") {
          const again = await supabase.from("categories").select("id, name, color, is_default").eq("owner_id", userId).order("created_at");
          categoryRows = again.data;
          categoryError = again.error;
        }
      }
      if (cancelled) return;
      if (categoryError) {
        showToast(`讀取類別失敗：${categoryError.message}`);
      } else {
        const loadedCategories = (categoryRows ?? []).map((row) => {
          const defaultCategory = row.is_default
            ? initialCategories.find((category) => category.name === row.name)
            : undefined;
          const color = defaultCategory?.color ?? row.color;
          return {
            id: row.id,
            name: row.name,
            color,
            softColor: defaultCategory?.softColor ?? `${color}1c`,
          };
        });
        setCategories(loadedCategories);
        setVisibleCategories(loadedCategories.map((item) => item.name));
        if (loadedCategories.length) setEventCategory(loadedCategories[0].name);
        const categoryNames = new Map((categoryRows ?? []).map((row) => [row.id, row.name]));
        const { data: eventRows, error: eventError } = await supabase
          .from("events").select("id, title, category_id, start_at, end_at").eq("owner_id", userId).order("start_at");
        if (eventError) {
          showToast(`讀取行程失敗：${eventError.message}`);
        } else if (!cancelled) {
          setUserItems((eventRows ?? []).map((row) => {
            const startDate = new Date(row.start_at);
            const endDate = new Date(row.end_at);
            return {
              id: row.id,
              title: row.title,
              category: categoryNames.get(row.category_id) ?? "學習",
              date: getDateKey(startDate),
              start: startDate.getHours() + startDate.getMinutes() / 60,
              end: startDate.getHours() + startDate.getMinutes() / 60 + (endDate.getTime() - startDate.getTime()) / 3_600_000,
            };
          }));
        }
      }
      let joinedGroupId: string | null = null;
      if (pendingInvite) {
        const { data, error } = await supabase.rpc("join_group_by_invite", { invite_code: pendingInvite });
        if (error) {
          showToast(`加入小組失敗：${error.message}`);
          if (error.message.includes("邀請連結無效")) clearPendingInvite();
        } else {
          joinedGroupId = data as string;
          clearPendingInvite();
        }
      }
      const { data: groupRows, error: groupError } = await supabase.rpc("get_my_groups");
      const { data: groupEventRows, error: groupEventError } = await supabase
        .from("app_group_events").select("id, group_id, title, start_at, end_at").order("start_at");
      if (!cancelled) {
        if (groupEventError) showToast(`讀取小組行程失敗：${groupEventError.message}`);
        else {
          const groupItems: ScheduleItem[] = (groupEventRows ?? []).map((row) => {
            const startDate = new Date(row.start_at);
            const startHour = startDate.getHours() + startDate.getMinutes() / 60;
            return {
              id: row.id,
              title: row.title,
              category: "小組行程",
              date: getDateKey(startDate),
              start: startHour,
              end: startHour + (new Date(row.end_at).getTime() - startDate.getTime()) / 3_600_000,
              group: true,
              groupId: row.group_id,
            };
          });
          setUserItems((current) => [...current.filter((item) => !item.group), ...groupItems]);
        }
        if (groupError) showToast(`讀取小組失敗：${groupError.message}`);
        else {
          const loaded = new Map<string, GroupInfo>();
          for (const row of (groupRows ?? []) as { group_id: string; group_name: string; member_id: string; member_name: string }[]) {
            const group = loaded.get(row.group_id) ?? { id: row.group_id, name: row.group_name, members: [] };
            group.members.push({ id: row.member_id, name: row.member_name });
            loaded.set(row.group_id, group);
          }
          const list = [...loaded.values()];
          setGroups(list);
          setActiveGroupId(joinedGroupId ?? list[0]?.id ?? "");
          if (joinedGroupId) {
            setMode("group");
            showToast("已成功加入小組");
          }
        }
        setDataLoading(false);
      }
    }
    void loadUserData();
    return () => { cancelled = true; };
  }, [supabase]);

  const todayKey = useSyncExternalStore(subscribeToClock, getTodayKey, () => "2026-11-16");

  // 切換到小組時讀取成員忙碌時段與顏色，之後每 30 秒及回到視窗時更新
  useEffect(() => {
    if (mode !== "group" || !currentUserId || !groups.some((group) => group.id === activeGroupId)) return;
    let cancelled = false;
    async function loadMemberData() {
      const [busy, colors, sharing] = await Promise.all([
        supabase.rpc("app_group_busy", { target_group: activeGroupId }),
        supabase.from("app_member_colors").select("user_id, color").eq("group_id", activeGroupId),
        supabase.rpc("get_my_group_busy_sharing", { target_group: activeGroupId }),
      ]);
      if (cancelled) return;
      const failure = busy.error ?? colors.error ?? sharing.error;
      if (failure) { showToast(`讀取成員忙碌時段失敗：${failure.message}`); return; }
      const rows = (busy.data ?? []) as { busy_id: string; member_id: string; busy_start: string; busy_end: string }[];
      setOtherBusy(rows.filter((row) => row.member_id !== currentUserId).map((row) => {
        const startDate = new Date(row.busy_start);
        const start = startDate.getHours() + startDate.getMinutes() / 60;
        return {
          id: `busy-${row.busy_id}`, title: "忙碌中", category: "忙碌中", date: getDateKey(startDate),
          start, end: start + (new Date(row.busy_end).getTime() - startDate.getTime()) / 3_600_000,
          masked: true, groupId: activeGroupId, ownerId: row.member_id,
        };
      }));
      setChosenColors(Object.fromEntries((colors.data ?? []).map((row) => [row.user_id, row.color])));
      setShareBusy(Boolean(sharing.data));
    }
    void loadMemberData();
    const timer = window.setInterval(() => void loadMemberData(), 30_000);
    const onFocus = () => void loadMemberData();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      setOtherBusy([]);
      setChosenColors({});
    };
  }, [supabase, mode, activeGroupId, currentUserId, groups]);

  // 自己的個人行程在小組畫面同樣只顯示為忙碌中
  const ownBusy: ScheduleItem[] = mode === "group"
    ? userItems.filter((item) => !item.group).map((item) => ({
      id: `busy-${item.id}`, title: "忙碌中", category: "忙碌中", date: item.date, start: item.start, end: item.end,
      masked: true, groupId: activeGroupId, ownerId: currentUserId,
    }))
    : [];
  const calendarItems = [...userItems, ...ownBusy, ...otherBusy];

  useEffect(() => {
    if (!currentUserId || messages.length === 0) return;
    try {
      window.localStorage.setItem(chatStorageKey(currentUserId), JSON.stringify(messages.slice(-MAX_SAVED_MESSAGES)));
    } catch {
      // 瀏覽器不允許儲存時，聊天仍可正常使用
    }
  }, [currentUserId, messages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, proposal, deleteCandidates, assistantOpen]);
  const anchorDate = useMemo(
    () => parseDateKey(calendarAnchorKey ?? todayKey),
    [calendarAnchorKey, todayKey],
  );
  const dates = useMemo(
    () => getCalendarDates(anchorDate, calendarView),
    [anchorDate, calendarView],
  );
  const weekDates = useMemo(
    () => getCalendarDates(anchorDate, "week"),
    [anchorDate],
  );
  const activeGroup = groups.find((group) => group.id === activeGroupId);
  const activeGroupName = activeGroup?.name ?? "小組模式";
  const memberColors: Record<string, string> = Object.fromEntries(
    [...(activeGroup?.members ?? [])].sort((left, right) => left.id.localeCompare(right.id))
      .map((member, index) => [member.id, chosenColors[member.id] ?? memberPalette[index % memberPalette.length]]),
  );
  const memberNeonColors: Record<string, string> = Object.fromEntries(
    Object.entries(memberColors).map(([id, stored]) => [id, memberNeon(stored, house)]),
  );
  function memberName(id?: string) {
    return activeGroup?.members.find((member) => member.id === id)?.name ?? "成員";
  }
  function getGroupBusyRanges(date: string, group = activeGroup): TimeRange[][] {
    if (!group) return [];

    // 自己的私人行程永遠只供自己排程使用；其他成員只有在開啟分享後
    // 才會由 app_group_busy RPC 回傳，且前端只會拿到遮罩後的時間。
    const participatingMemberIds = new Set<string>([currentUserId]);
    for (const item of otherBusy) {
      if (item.date === date && item.groupId === group.id && item.ownerId) {
        participatingMemberIds.add(item.ownerId);
      }
    }

    const groupEventRanges = calendarItems
      .filter((item) => item.date === date && item.group && item.groupId === group.id)
      .map(({ start, end }) => ({ start, end }));

    return [...participatingMemberIds].map((memberId) => {
      const personalRanges = memberId === currentUserId
        ? userItems
            .filter((item) => item.date === date && !item.group && !item.masked)
            .map(({ start, end }) => ({ start, end }))
        : otherBusy
            .filter((item) => item.date === date && item.groupId === group.id && item.ownerId === memberId)
            .map(({ start, end }) => ({ start, end }));

      return [...groupEventRanges, ...personalRanges];
    });
  }
  function hasProposalConflict(suggestion: Proposal) {
    if (isPastSchedule(suggestion.date, suggestion.start)) return true;
    const existingRanges = suggestion.group
      ? getGroupBusyRanges(
        suggestion.date,
        groups.find((group) => group.id === suggestion.groupId),
      )
      : [calendarItems
        .filter((item) => item.date === suggestion.date && !item.masked)
        .map(({ start, end }) => ({ start, end }))];
    return existingRanges.some((ranges) => hasTimeConflict(
      { start: suggestion.start, end: suggestion.end },
      ranges,
    ));
  }
  const groupBusyRangesByDay = weekDates.map((date) => getGroupBusyRanges(getDateKey(date)));
  const visibleItems = calendarItems.filter((item) => {
    if (mode === "group") {
      return item.groupId === activeGroup?.id && (item.group || item.masked);
    }
    if (item.masked) return false;
    if (item.group) return !hiddenIds.includes(item.id) && groups.some((group) => group.id === item.groupId);
    return visibleCategories.includes(item.category);
  });

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  function toggleCategory(name: string) {
    setVisibleCategories((current) => current.includes(name)
      ? current.filter((category) => category !== name)
      : [...current, name]);
  }

  function openEventModal() {
    setEditingEventId(null);
    setEventTitle("");
    const anchorKey = getDateKey(anchorDate);
    const selectedDate = anchorKey < todayKey ? todayKey : anchorKey;
    const suggestedTimes = getSuggestedEventTimes(selectedDate, todayKey);
    setEventDay(selectedDate);
    setEventStart(suggestedTimes.start);
    setEventEnd(suggestedTimes.end);
    setModal("event");
  }

  function openEditEvent(item: ScheduleItem) {
    setEditingEventId(item.id);
    setEventTitle(item.title);
    setEventCategory(item.category);
    setEventDay(item.date);
    setEventStart(formatTime(item.start));
    setEventEnd(item.end >= 24 ? "00:00" : formatTime(item.end));
    setModal("event");
  }

  async function deleteEvent() {
    if (!editingEventId || !window.confirm("確定要刪除這個行程嗎？")) return;
    const { data, error } = await supabase.from("events").delete().eq("id", editingEventId).select("id");
    if (error || !data?.length) { showToast(`刪除失敗：${error?.message ?? "沒有刪除權限"}`); return; }
    setUserItems((current) => current.filter((item) => item.id !== editingEventId));
    setModal(null);
    showToast("行程已刪除");
  }

  function openCategoryModal(category?: Category) {
    setEditingCategoryId(category?.id ?? null);
    setCategoryName(category?.name ?? "");
    setCategoryColor(category?.color ?? categoryPalette[3]);
    setModal("category");
  }

  async function deleteCategory() {
    const target = categories.find((item) => item.id === editingCategoryId);
    if (!target) return;
    const fallback = categories.find((item) => item.id !== target.id && item.name !== target.name);
    if (!fallback) { showToast("至少要保留一個類別"); return; }
    if (!window.confirm(`刪除「${target.name}」？原本的行程會移到「${fallback.name}」。`)) return;
    const moved = await supabase.from("events").update({ category_id: fallback.id }).eq("category_id", target.id);
    if (moved.error) { showToast(`刪除失敗：${moved.error.message}`); return; }
    const { data, error } = await supabase.from("categories").delete().eq("id", target.id).select("id");
    if (error || !data?.length) { showToast(`刪除失敗：${error?.message ?? "沒有刪除權限"}`); return; }
    setUserItems((current) => current.map((item) => !item.group && item.category === target.name ? { ...item, category: fallback.name } : item));
    setCategories((current) => current.filter((item) => item.id !== target.id));
    setVisibleCategories((current) => [...current.filter((name) => name !== target.name && name !== fallback.name), fallback.name]);
    setEventCategory(fallback.name);
    setProposal(null);
    setModal(null);
    showToast("類別已刪除");
  }

  async function saveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = eventTitle.trim();
    const [startHour, startMinute] = eventStart.split(":").map(Number);
    const [endHour, endMinute] = eventEnd.split(":").map(Number);
    const start = startHour + startMinute / 60;
    const end = eventEnd === "00:00" ? 24 : endHour + endMinute / 60;
    const endClock = eventEnd === "00:00" ? "24:00" : eventEnd;
    const editing = userItems.find((item) => item.id === editingEventId);
    if (!title) {
      showToast("請輸入標題");
      return;
    }
    if (!isValidTimeRange({ start, end })) {
      showToast("結束時間必須晚於開始時間");
      return;
    }
    if (start < DAY_START) {
      showToast("開始時間最早是早上 06:00");
      return;
    }
    const selectedDate = eventDay || getDateKey(anchorDate);
    const timeChanged = !editing || editing.date !== selectedDate || editing.start !== start;
    if (timeChanged && isPastSchedule(selectedDate, start)) {
      showToast("不能安排已經過去的日期或時間");
      return;
    }
    const conflictingItems = calendarItems
      .filter((item) => item.date === selectedDate && item.id !== editingEventId
        && (mode === "group" && !editing
          ? item.group && item.groupId === activeGroup?.id
          : !item.group && !item.masked))
      .map(({ start: itemStart, end: itemEnd }) => ({ start: itemStart, end: itemEnd }));
    const conflict = hasTimeConflict({ start, end }, conflictingItems);
    if (conflict) {
      showToast("這個時段已有行程，請調整時間");
      return;
    }
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) { showToast("請先登入再新增行程"); return; }
    if (mode === "group" && !editing) {
      if (!activeGroup) { showToast("請先選擇小組"); return; }
      const { data: savedGroupEvent, error: groupSaveError } = await supabase.from("app_group_events").insert({
        group_id: activeGroup.id,
        title,
        start_at: new Date(`${selectedDate}T${eventStart}:00`).toISOString(),
        end_at: new Date(`${selectedDate}T${endClock}:00`).toISOString(),
      }).select("id").single();
      if (groupSaveError || !savedGroupEvent) { showToast(`儲存失敗：${groupSaveError?.message ?? "資料庫沒有回傳資料"}`); return; }
      setUserItems((current) => [...current, {
        id: savedGroupEvent.id, title, category: "小組行程", date: selectedDate, start, end,
        group: true, groupId: activeGroup.id,
      }]);
      setCalendarAnchorKey(selectedDate);
      setEventTitle("");
      setModal(null);
      showToast("小組行程已儲存");
      return;
    }
    const selectedCategory = categories.find((item) => item.name === eventCategory);
    if (!selectedCategory) { showToast("找不到行程類別，請重新選擇"); return; }
    if (editing) {
      if (lockedIds.includes(editing.id) && !window.confirm("這個讀書時段已鎖定，確定要修改嗎？")) {
        return;
      }
      const { data, error: updateError } = await supabase.from("events").update({
        category_id: selectedCategory.id,
        title,
        start_at: new Date(`${selectedDate}T${eventStart}:00`).toISOString(),
        end_at: new Date(`${selectedDate}T${endClock}:00`).toISOString(),
      }).eq("id", editing.id).select("id");
      if (updateError || !data?.length) { showToast(`修改失敗：${updateError?.message ?? "沒有修改權限"}`); return; }
      setUserItems((current) => current.map((item) => item.id === editing.id
        ? { ...item, title, category: eventCategory, date: selectedDate, start, end } : item));
      setCalendarAnchorKey(selectedDate);
      setModal(null);
      showToast("行程已修改");
      return;
    }
    const { data: savedEvent, error } = await supabase.from("events").insert({
      owner_id: authData.user.id,
      category_id: selectedCategory.id,
      title,
      start_at: new Date(`${selectedDate}T${eventStart}:00`).toISOString(),
      end_at: new Date(`${selectedDate}T${endClock}:00`).toISOString(),
      is_group_public: false,
    }).select("id").single();
    if (error || !savedEvent) { showToast(`儲存失敗：${error?.message ?? "資料庫沒有回傳資料"}`); return; }
    setUserItems((current) => [...current, {
      id: savedEvent.id, title, category: eventCategory, date: selectedDate, start, end,
    }]);
    setCalendarAnchorKey(selectedDate);
    setEventTitle("");
    setModal(null);
    showToast("行程已成功儲存到資料庫");
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = categoryName.trim();
    if (!name) {
      showToast("請輸入類別名稱");
      return;
    }
    if (categories.some((category) => category.name === name && category.id !== editingCategoryId)) {
      showToast("類別名稱已存在");
      return;
    }
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) { showToast("請先登入再新增類別"); return; }
    const previous = categories.find((item) => item.id === editingCategoryId);
    if (previous) {
      const { data, error: updateError } = await supabase.from("categories")
        .update({ name, color: categoryColor }).eq("id", previous.id).select("id");
      if (updateError || !data?.length) { showToast(`修改失敗：${updateError?.message ?? "沒有修改權限"}`); return; }
      setCategories((current) => current.map((item) => item.id === previous.id ? { ...item, name, color: categoryColor, softColor: `${categoryColor}1c` } : item));
      setUserItems((current) => current.map((item) => !item.group && item.category === previous.name ? { ...item, category: name } : item));
      setVisibleCategories((current) => current.map((item) => item === previous.name ? name : item));
      if (eventCategory === previous.name) setEventCategory(name);
      setProposal(null);
      setModal(null);
      showToast("類別已修改");
      return;
    }
    const { data: savedCategory, error } = await supabase.from("categories").insert({
      owner_id: authData.user.id, name, color: categoryColor, is_default: false,
    }).select("id, name, color").single();
    if (error || !savedCategory) {
      showToast(error?.code === "23505" ? "類別名稱已存在" : `新增類別失敗：${error?.message ?? "未知錯誤"}`);
      return;
    }
    const newCategory = { id: savedCategory.id, name: savedCategory.name, color: savedCategory.color, softColor: `${savedCategory.color}1c` };
    setCategories((current) => [...current, newCategory]);
    setVisibleCategories((current) => [...current, name]);
    setEventCategory(name);
    setCategoryName("");
    setModal(null);
    showToast("新類別已儲存到資料庫");
  }

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateGroupName(groupName);
    if (!validation.valid) {
      showToast(validation.message);
      return;
    }
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) { showToast("請先登入再建立小組"); return; }
    const { data: savedGroup, error } = await supabase.from("groups").insert({
      name: validation.name, owner_id: authData.user.id,
    }).select("id, name").single();
    if (error || !savedGroup) { showToast(`建立小組失敗：${error?.message ?? "未知錯誤"}`); return; }
    const { error: memberError } = await supabase.from("group_members").insert({
      group_id: savedGroup.id, user_id: authData.user.id, role: "owner",
    });
    if (memberError) {
      showToast(`小組已建立，但加入成員失敗：${memberError.message}`);
      return;
    }
    const group: GroupInfo = {
      id: savedGroup.id, name: savedGroup.name,
      members: [{
        id: authData.user.id,
        name: typeof authData.user.user_metadata?.full_name === "string" && authData.user.user_metadata.full_name.trim()
          ? authData.user.user_metadata.full_name.trim()
          : authData.user.email?.split("@")[0] ?? "我",
      }],
    };
    setGroups((current) => [...current, group]);
    setActiveGroupId(group.id);
    setGroupName("");
    setModal(null);
    setMode("group");
    showToast("小組已儲存到資料庫");
  }

  function applyButlerOutput(
    userText: string,
    output: {
      reply: string;
      toolRecords: McpExecutionRecord[];
      proposals?: { title: string; category: string; date: string; start: number; end: number; locked?: boolean }[];
      deleteCandidates?: { id: string; title: string; date: string; start: number; end: number; category?: string }[];
      availabilityResult?: {
        dateKeys: string[];
        durationHours: number;
        isGroupQuery: boolean;
        periodLabel: string;
        slots: Array<{ date: string; start: number; end: number }>;
      };
    },
    appendUserMessage: boolean,
  ) {
    if (output.toolRecords.length > 0) {
      setMcpRecords((current) => [...output.toolRecords, ...current].slice(0, 12));
    }

    if (output.deleteCandidates) {
      setMessages((current) =>
        appendUserMessage ? [...current, userText, output.reply] : [...current, output.reply],
      );
      setDeleteCandidates(
        output.deleteCandidates.length > 0
          ? output.deleteCandidates.map((item) => ({ ...item, category: item.category ?? "工作" }))
          : null,
      );
      return;
    }

    if (output.availabilityResult) {
      const av = output.availabilityResult;
      setLastAvailabilityQuery({
        dateKeys: av.dateKeys,
        durationHours: av.durationHours,
        groupId: av.isGroupQuery ? activeGroup?.id ?? null : null,
        groupName: av.isGroupQuery ? activeGroup?.name ?? null : null,
        isGroupQuery: av.isGroupQuery,
        periodLabel: av.periodLabel,
      });
      const slotLines = av.slots.slice(0, 8).map((slot) => (
        `• ${dateLabel(parseDateKey(slot.date))}（${weekdayLabel(parseDateKey(slot.date))}） ${formatTime(slot.start)} – ${formatTime(slot.end)}`
      ));
      const replyText = av.slots.length === 0
        ? `${av.periodLabel}找不到至少 ${av.durationHours} 小時的${av.isGroupQuery ? "小組共同" : ""}空檔。`
        : `${av.isGroupQuery ? `「${activeGroup?.name ?? ""}」你與已開啟分享的成員` : "你"}${av.periodLabel}至少 ${av.durationHours} 小時的空檔：\n${slotLines.join("\n")}${av.slots.length > 8 ? `\n（另有 ${av.slots.length - 8} 個時段）` : ""}`;
      setMessages((current) =>
        appendUserMessage ? [...current, userText, replyText] : [...current, replyText],
      );
      return;
    }

    setMessages((current) =>
      appendUserMessage ? [...current, userText, output.reply] : [...current, output.reply],
    );
    if (output.proposals && output.proposals.length > 0) {
      setLastRequest({ text: userText, rejected: [] });
      setProposal(toProposals(output.proposals));
    }
  }

  function openQuickStudyForm() {
    const defaultExam = shiftCalendarDate(parseDateKey(todayKey), "week", 1);
    setStudySubject("");
    setStudyExamDate(getDateKey(defaultExam));
    setStudyChapters("8");
    setStudySessionHours(2);
    setQuickForm("study");
  }

  function openQuickScheduleForm() {
    const tomorrow = new Date(parseDateKey(todayKey));
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowKey = getDateKey(tomorrow);
    setQuickRows([
      { title: "", date: tomorrowKey, period: "下午", duration: 2 },
      { title: "", date: tomorrowKey, period: "晚上", duration: 1 },
    ]);
    setQuickForm("schedule");
  }

  function openQuickAvailabilityForm() {
    setAvailScope("this-week");
    setAvailDuration(2);
    setAvailPeriod("不限");
    setQuickForm("availability");
  }

  async function submitQuickAvailabilityForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scopeLabels: Record<typeof availScope, string> = {
      "this-week": "這週",
      "next-week": "下週",
      today: "今天",
      tomorrow: "明天",
      "this-month": "本月",
      "next-month": "下個月",
      "this-year": "今年",
      "next-year": "明年",
    };
    const scopeLabel = scopeLabels[availScope];
    const periodText = availPeriod === "不限" ? "" : availPeriod;
    const prompt = `${scopeLabel}${periodText}什麼時候有 ${availDuration} 小時空檔？`;
    setQuickForm(null);
    await submitPromptText(prompt);
  }

  async function submitQuickStudyForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const subject = studySubject.trim();
    if (!subject) { showToast("請填寫考試科目名稱"); return; }
    if (!studyExamDate) { showToast("請選擇考試日期"); return; }
    const rawChapters = studyChapters.trim();
    const isCount = /^\d+$/.test(rawChapters);
    const topics = isCount ? [] : rawChapters.split(/[、,，\n]+/).map((s) => s.trim()).filter(Boolean);
    const chapterCount = isCount ? Number(rawChapters) : undefined;
    if (!chapterCount && topics.length === 0) { showToast("請填寫章節數或主題"); return; }

    const isGroupMode = mode === "group";
    const mcpServer = createRiriMcpServer();
    const mcpClient = new McpClient(
      new InProcessMcpTransport(mcpServer, () => ({
        now: new Date(),
        viewDateKeys: weekDates.map(getDateKey),
        categoryNames: categories.map((item) => item.name),
        events: userItems,
        busyFor: (dateKey) => (
          isGroupMode
            ? getGroupBusyRanges(dateKey, activeGroup)
            : [calendarItems
              .filter((item) => item.date === dateKey && !item.masked)
              .map(({ start, end }) => ({ start, end }))]
        ),
      })),
    );

    await mcpClient.listTools();
    const { result, record } = await mcpClient.callTool("create_study_plan", {
      subject,
      examDateKey: studyExamDate,
      topics,
      chapterCount,
      mode: planMode,
      sessionHours: studySessionHours,
    });
    setMcpRecords((current) => [record, ...current].slice(0, 12));

    const summaryText = `安排「${subject}」讀書計畫（${studyExamDate} 考，${isCount ? `共 ${chapterCount} 章` : topics.join("、")}，${PLAN_MODE_LABELS[planMode]}）`;
    if (result.isError) {
      setMessages((current) => [...current, summaryText, result.content[0]?.text ?? "無法產生讀書計畫"]);
      return;
    }

    const sessions = (result.structuredContent?.sessions as StudySession[] | undefined) ?? [];
    setQuickForm(null);
    setMessages((current) => [...current, summaryText, `${result.content[0]?.text ?? ""} 請確認下方排程提案，確認後才會寫入行事曆並鎖定。`]);
    setProposal(toProposals(sessions.map((s) => ({
      title: s.title,
      category: s.category,
      date: s.dateKey,
      start: s.start,
      end: s.end,
      locked: true,
    }))));
  }

  async function submitQuickScheduleForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filled = quickRows.filter((row) => row.title.trim());
    if (filled.length === 0) { showToast("請至少填寫一項要安排的事情"); return; }

    const promptSegments = filled.map((row) => {
      const d = parseDateKey(row.date || todayKey);
      const datePart = `${d.getMonth() + 1}/${d.getDate()}`;
      const periodPart = row.period === "不限" ? "" : row.period;
      return `${datePart} ${periodPart}排 ${row.duration} 小時 ${row.title.trim()}`.replace(/\s+/g, " ");
    });
    const combinedPrompt = promptSegments.join("，");
    setQuickForm(null);
    await submitPromptText(combinedPrompt);
  }

  async function submitPromptText(rawText: string) {
    const text = rawText.trim();
    if (!text) return;
    setDraft("");
    setProposal(null);
    setDeleteCandidates(null);

    const isGroupMode = mode === "group";
    if (isGroupMode && !activeGroup) {
      setMessages((current) => [...current, text, "請先選擇或建立小組，我才能協調成員的共同空檔。"]);
      return;
    }

    try {
      const studySessions: StudySession[] = userItems
        .filter((item) => lockedIds.includes(item.id) && !item.group && !item.masked)
        .map((item) => ({
          id: item.id,
          title: item.title,
          category: "學習",
          dateKey: item.date,
          start: item.start,
          end: item.end,
          locked: true,
        }));

      const mcpServer = createRiriMcpServer();
      const mcpClient = new McpClient(
        new InProcessMcpTransport(mcpServer, () => ({
          now: new Date(),
          viewDateKeys: weekDates.map(getDateKey),
          categoryNames: categories.map((item) => item.name),
          events: userItems,
          studySessions,
          busyFor: (dateKey) => (
            isGroupMode
              ? getGroupBusyRanges(dateKey, activeGroup)
              : [calendarItems
                .filter((item) => item.date === dateKey && !item.masked)
                .map(({ start, end }) => ({ start, end }))]
          ),
          defaultTitle: isGroupMode && isGroupScheduleShortcut(text) ? "小組會議" : undefined,
        })),
      );

      const response = await runButlerWithMcp({
        text,
        mcpClient,
        persona,
        planMode,
        viewDateKeys: weekDates.map(getDateKey),
        isGroupMode,
        activeGroupId: activeGroup?.id ?? null,
        activeGroupName: activeGroup?.name ?? null,
        lastAvailabilityQuery,
      });

      applyButlerOutput(text, response, true);
    } catch {
      showToast("執行 MCP 工具時發生錯誤");
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitPromptText(draft);
  }

  function buildPlan(text: string, rejected: ButlerRequest["rejected"]) {
    const isGroupMode = mode === "group";
    return planFromMessage(text, {
      viewDateKeys: weekDates.map(getDateKey),
      busyFor: (dateKey) => {
        const skipped = rejected.filter((item) => item.date === dateKey);
        const members = isGroupMode
          ? getGroupBusyRanges(dateKey, activeGroup)
          : [calendarItems
            .filter((item) => item.date === dateKey && !item.masked)
            .map(({ start, end }) => ({ start, end }))];
        return (members.length ? members : [[]]).map((ranges) => [...ranges, ...skipped]);
      },
      categoryNames: categories.map((item) => item.name),
      defaultTitle: isGroupMode && isGroupScheduleShortcut(text) ? "小組會議" : undefined,
    });
  }

  function toProposals(items: { title: string; category: string; date: string; start: number; end: number; locked?: boolean }[]): Proposal[] {
    const isGroupMode = mode === "group";
    return items.map((item) => ({
      ...item,
      category: isGroupMode ? "小組行程"
        : categories.some((entry) => entry.name === item.category) ? item.category : categories[0]?.name ?? item.category,
      group: isGroupMode,
      groupId: isGroupMode ? activeGroup?.id : undefined,
      locked: item.locked,
    }));
  }

  function suggestAnother() {
    if (!proposal || !lastRequest) return;
    const rejected = [...lastRequest.rejected, ...proposal.map(({ date, start, end }) => ({ date, start, end }))];
    const result = buildPlan(lastRequest.text, rejected);
    if (!result.success) { showToast("這個條件下沒有其他時段了，可以直接修改提案的日期或時間"); return; }
    setLastRequest({ ...lastRequest, rejected });
    setProposal(toProposals(result.proposals));
  }

  function updateProposal(index: number, change: Partial<Proposal>) {
    setProposal((current) => current?.map((item, position) => position === index ? { ...item, ...change } : item) ?? null);
  }

  async function confirmProposal() {
    if (!proposal || proposal.length === 0) return;
    const signature = JSON.stringify(proposal.map((item) => ({
      title: item.title,
      category: item.category,
      date: item.date,
      start: item.start,
      end: item.end,
      groupId: item.groupId,
    })));
    if (confirmedProposalSignatures.current.has(signature)) {
      setProposal(null);
      return;
    }

    if (proposal.some((item) => !item.date || !isValidTimeRange(item) || item.start < DAY_START || item.end > 24)) {
      showToast("請確認日期與時間（06:00–24:00）");
      return;
    }
    const hasConflict = proposal.some((item, index) => hasProposalConflict(item)
      || proposal.slice(index + 1).some((other) => other.date === item.date && hasTimeConflict(item, [other])));
    if (hasConflict) {
      showToast("這個時段有衝突或已經過去，請修改時間或換一個時段");
      return;
    }
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) { showToast("請先登入才能儲存 AI 排程"); return; }
    if (proposal.some((item) => item.group)) {
      const groupRows = proposal.map((item) => ({
        group_id: item.groupId,
        title: item.title,
        start_at: new Date(`${item.date}T${formatTime(item.start)}:00`).toISOString(),
        end_at: new Date(`${item.date}T${formatTime(item.end)}:00`).toISOString(),
      }));
      const { data: savedGroupRows, error: groupSaveError } = await supabase.from("app_group_events").insert(groupRows).select("id");
      if (groupSaveError || !savedGroupRows || savedGroupRows.length !== proposal.length) {
        showToast(`小組排程儲存失敗：${groupSaveError?.message ?? "資料筆數不符"}`);
        return;
      }
      confirmedProposalSignatures.current.add(signature);
      setUserItems((current) => [...current, ...proposal.map((item, index) => ({ ...item, id: savedGroupRows[index].id }))]);
      setCalendarAnchorKey(proposal[0].date);
      setProposal(null);
      showToast("小組排程已儲存");
      return;
    }
    const rows = proposal.map((item) => {
      const category = categories.find((entry) => entry.name === item.category) ?? categories[0];
      return {
        owner_id: authData.user!.id,
        category_id: category?.id ?? null,
        title: item.title,
        start_at: new Date(`${item.date}T${formatTime(item.start)}:00`).toISOString(),
        end_at: new Date(`${item.date}T${formatTime(item.end)}:00`).toISOString(),
        is_group_public: false,
      };
    });
    const { data: savedRows, error } = await supabase.from("events").insert(rows).select("id");
    if (error || !savedRows || savedRows.length !== proposal.length) {
      showToast(`AI 排程儲存失敗：${error?.message ?? "資料筆數不符"}`);
      return;
    }
    confirmedProposalSignatures.current.add(signature);
    const newlyLockedIds = savedRows
      .filter((_, index) => proposal[index]?.locked)
      .map((row) => row.id);
    if (newlyLockedIds.length > 0) {
      const nextLocked = [...new Set([...lockedIds, ...newlyLockedIds])];
      setLockedIds(nextLocked);
      try {
        window.localStorage.setItem(lockedStorageKey(currentUserId), JSON.stringify(nextLocked));
      } catch {
        // 忽略無法寫入瀏覽器儲存空間的情況
      }
    }
    setUserItems((current) => [...current, ...proposal.map((item, index) => ({
      ...item,
      category: categories.some((entry) => entry.name === item.category) ? item.category : categories[0]?.name ?? item.category,
      id: savedRows[index].id,
    }))]);
    setCalendarAnchorKey(proposal[0].date);
    setProposal(null);
    showToast(newlyLockedIds.length > 0 ? "讀書計畫已儲存並鎖定時段" : "AI 排程已成功儲存到資料庫");
  }

  function joinByLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = joinLink.trim();
    // 可貼完整的邀請連結，或只貼邀請碼
    const code = text.match(/invite=([A-Za-z0-9-]+)/)?.[1] ?? text.match(/^[a-f0-9]{32}$/i)?.[0];
    if (!code) { showToast("請貼上完整的邀請連結"); return; }
    setJoinLink("");
    setModal(null);
    // 網址的 # 改變後頁面會重新載入，並自動加入小組
    window.location.hash = `invite=${code}`;
  }

  function saveHidden(ids: string[]) {
    setHiddenIds(ids);
    try {
      window.localStorage.setItem(hiddenStorageKey(currentUserId), JSON.stringify(ids));
    } catch {
      // 無法儲存時，重新整理後會恢復顯示
    }
  }

  function hideFromPersonal(item: ScheduleItem) {
    saveHidden([...new Set([...hiddenIds, item.id])]);
    setDeleteCandidates((current) => {
      const left = current?.filter((entry) => entry.id !== item.id) ?? [];
      return left.length ? left : null;
    });
    showToast("已從你的個人行事曆隱藏，小組裡仍然保留");
  }

  async function removeItem(item: ScheduleItem) {
    const when = `${dateLabel(parseDateKey(item.date))} ${formatTime(item.start)}`;
    const lockWarning = lockedIds.includes(item.id) ? "\n這是已鎖定的讀書時段，刪除前請再次確認。" : "";
    const warning = item.group ? "\n這是小組行程，刪除後所有成員都看不到。" : lockWarning;
    if (!window.confirm(`確定要刪除「${item.title}」（${when}）嗎？${warning}`)) return;
    const { data, error } = await supabase.from(item.group ? "app_group_events" : "events").delete().eq("id", item.id).select("id");
    if (error || !data?.length) {
      showToast(`刪除失敗：${error?.message ?? (item.group ? "只有建立行程的人或小組建立者可以刪除" : "沒有刪除權限")}`);
      return;
    }
    if (lockedIds.includes(item.id)) {
      const nextLocked = lockedIds.filter((id) => id !== item.id);
      setLockedIds(nextLocked);
      try {
        window.localStorage.setItem(lockedStorageKey(currentUserId), JSON.stringify(nextLocked));
      } catch {
        // 忽略無法寫入瀏覽器儲存空間的情況
      }
    }
    setUserItems((current) => current.filter((entry) => entry.id !== item.id));
    setDeleteCandidates((current) => {
      const left = current?.filter((entry) => entry.id !== item.id) ?? [];
      return left.length ? left : null;
    });
    showToast(`已刪除「${item.title}」`);
  }

  async function removeAllCandidates() {
    if (!deleteCandidates || deleteCandidates.length === 0) return;
    const count = deleteCandidates.length;
    const hasGroup = deleteCandidates.some((item) => item.group);
    const hasLocked = deleteCandidates.some((item) => lockedIds.includes(item.id));
    const notes = [
      hasGroup ? "包含小組行程，刪除後所有成員都看不到。" : "",
      hasLocked ? "包含已鎖定的讀書時段。" : "",
    ].filter(Boolean).join("\n");
    if (!window.confirm(`確定要一鍵刪除這 ${count} 筆行程嗎？${notes ? `\n${notes}` : ""}`)) return;

    const personalIds = deleteCandidates.filter((item) => !item.group).map((item) => item.id);
    const groupIds = deleteCandidates.filter((item) => item.group).map((item) => item.id);
    const deletedIds = new Set<string>();

    if (personalIds.length > 0) {
      const { data, error } = await supabase.from("events").delete().in("id", personalIds).select("id");
      if (error) {
        showToast(`批次刪除失敗：${error.message}`);
        return;
      }
      for (const row of data ?? []) deletedIds.add(row.id);
    }

    if (groupIds.length > 0) {
      const { data, error } = await supabase.from("app_group_events").delete().in("id", groupIds).select("id");
      if (error) {
        showToast(`小組行程批次刪除失敗：${error.message}`);
        return;
      }
      for (const row of data ?? []) deletedIds.add(row.id);
    }

    if (deletedIds.size === 0) {
      showToast("沒有刪除任何行程（可能沒有刪除權限）");
      return;
    }

    const remainingLocked = lockedIds.filter((id) => !deletedIds.has(id));
    if (remainingLocked.length !== lockedIds.length) {
      setLockedIds(remainingLocked);
      try {
        window.localStorage.setItem(lockedStorageKey(currentUserId), JSON.stringify(remainingLocked));
      } catch {
        // 忽略無法寫入瀏覽器儲存空間的情況
      }
    }

    setUserItems((current) => current.filter((entry) => !deletedIds.has(entry.id)));
    const remainingCandidates = deleteCandidates.filter((entry) => !deletedIds.has(entry.id));
    setDeleteCandidates(remainingCandidates.length > 0 ? remainingCandidates : null);
    showToast(`已一鍵刪除 ${deletedIds.size} 筆行程`);
  }

  function clearChat() {
    if (!window.confirm("確定要清除聊天紀錄嗎？行事曆上的行程不會被刪除。")) return;
    try {
      window.localStorage.removeItem(chatStorageKey(currentUserId));
    } catch {
      // 忽略無法存取瀏覽器儲存空間的情況
    }
    setMessages([]);
    setMcpRecords([]);
    setProposal(null);
    setDeleteCandidates(null);
    setLastRequest(null);
    setLastAvailabilityQuery(null);
  }

  function selectPersona(personaId: string) {
    const next = savePersonaStore(currentUserId, { ...personaStore, activeId: personaId });
    setPersonaStore(next);
    const chosen = next.personas.find((p) => p.id === personaId);
    if (chosen) {
      showToast(`已切換人設為「${chosen.name}」`);
    }
  }

  function startNewPersonaDraft() {
    setEditingPersonaId(null);
    setPersonaDraft({ name: "", tone: "warm", catchphrase: "", strictness: 3, description: "" });
  }

  function editSavedPersona(target: SavedAiPersona) {
    setEditingPersonaId(target.id);
    setPersonaDraft({
      name: target.name,
      tone: target.tone,
      catchphrase: target.catchphrase,
      strictness: target.strictness,
      description: target.description ?? "",
    });
  }

  function savePersonaSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { store: nextStore, saved } = upsertSavedPersona(personaStore, personaDraft, editingPersonaId);
    const persisted = savePersonaStore(currentUserId, nextStore);
    setPersonaStore(persisted);
    setEditingPersonaId(saved.id);
    setModal(null);
    showToast(`已儲存並切換為「${saved.name}」`);
  }

  function removePersona(personaId: string) {
    const target = personaStore.personas.find((p) => p.id === personaId);
    if (!target || target.isDefault) return;
    if (!window.confirm(`確定要刪除人設「${target.name}」嗎？\n與這個人設的所有聊天紀錄都會完整保留。`)) return;
    const nextStore = savePersonaStore(currentUserId, deleteSavedPersona(personaStore, personaId));
    setPersonaStore(nextStore);
    if (editingPersonaId === personaId) {
      startNewPersonaDraft();
    }
    showToast(`已刪除人設「${target.name}」，聊天紀錄已保留`);
  }

  async function renameActiveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeGroup) return;
    const validation = validateGroupName(renameGroupName);
    if (!validation.valid) {
      showToast(validation.message);
      return;
    }
    const { data, error } = await supabase
      .from("groups")
      .update({ name: validation.name })
      .eq("id", activeGroup.id)
      .select("id, name");
    if (error || !data?.length) {
      showToast(`修改組名失敗：${error?.message ?? "只有小組建立者可以修改組名"}`);
      return;
    }
    setGroups((current) => current.map((g) => (g.id === activeGroup.id ? { ...g, name: validation.name } : g)));
    setModal(null);
    showToast(`小組名稱已更新為「${validation.name}」`);
  }

  async function chooseMyColor(color: string) {
    if (!activeGroup) return;
    const { error } = await supabase.from("app_member_colors")
      .upsert({ group_id: activeGroup.id, user_id: currentUserId, color }, { onConflict: "group_id,user_id" });
    if (error) { showToast(`儲存顏色失敗：${error.message}`); return; }
    setChosenColors((current) => ({ ...current, [currentUserId]: color }));
    showToast("你的顏色已更新");
  }

  async function toggleBusySharing() {
    if (!activeGroup || !currentUserId) return;

    const nextValue = !shareBusy;
    const { data, error } = await supabase.rpc("set_my_group_busy_sharing", {
      target_group: activeGroup.id,
      enabled: nextValue,
    });

    if (error) {
      showToast(`更新忙碌時間分享失敗：${error.message}`);
      return;
    }

    setShareBusy(Boolean(data));
    showToast(nextValue ? "已開啟這個小組的忙碌時間分享" : "已關閉這個小組的忙碌時間分享");
  }

  async function copyInvite() {
    if (!activeGroup) return;
    const { data: code, error } = await supabase.rpc("get_group_invite", { target_group: activeGroup.id });
    if (error || !code) { showToast(`產生邀請連結失敗：${error?.message ?? "未知錯誤"}`); return; }
    const link = buildInviteLink(window.location.origin, code as string);
    try {
      await navigator.clipboard.writeText(link);
      showToast("邀請連結已複製，傳給朋友就能加入");
    } catch {
      window.prompt("請手動複製邀請連結", link);
    }
  }

  return (
    <main className="app-shell">
      <MagicLayer />
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="日日首頁">
          <span className="brand-mark"><Icon name="door" size={20} /></span>
          <span className="brand-text">
            <span className="brand-name"><em>Room of</em>Requirement</span>
            <small className="brand-sub">有求必應室</small>
          </span>
        </a>
        <div className="workspace-label">工作空間</div>
        <nav className="main-nav" aria-label="主要導覽">
          <button className={`nav-item ${mode === "personal" ? "selected" : ""}`} onClick={() => setMode("personal")}>
            <Icon name="calendar" /><span>個人行事曆</span>
          </button>
          <button className={`nav-item ${mode === "group" ? "selected" : ""}`} onClick={() => setMode("group")}>
            <Icon name="users" /><span>小組模式</span><span className="nav-count">{groups.length}</span>
          </button>
        </nav>

        {mode === "personal" ? (
          <section className="side-section">
            <div className="section-heading">
              <span>我的類別</span>
              <button className="icon-button subtle" onClick={() => openCategoryModal()} aria-label="新增類別"><Icon name="plus" size={16} /></button>
            </div>
            <div className="category-list">
              {categories.map((category) => (
                <div key={category.id} style={{ display: "flex", alignItems: "center" }}>
                  <label className="category-option" style={{ flex: 1 }}>
                    <input type="checkbox" checked={visibleCategories.includes(category.name)} onChange={() => toggleCategory(category.name)} />
                    <span className="category-dot" style={{ backgroundColor: neonColors[neonSlotForCategory(category, category.name) - 1] }} />
                    <span>{category.name}</span>
                    <span className="category-total">{calendarItems.filter((item) => item.category === category.name).length}</span>
                  </label>
                  <button type="button" className="icon-button subtle" onClick={() => openCategoryModal(category)} aria-label={`編輯類別 ${category.name}`} title="改名、換色或刪除"><Icon name="dots" size={15} /></button>
                </div>
              ))}
            </div>
            <button className="add-category" onClick={() => openCategoryModal()}><Icon name="plus" size={15} />新增類別</button>
          </section>
        ) : (
          <section className="side-section">
            <div className="section-heading"><span>我的小組</span><button className="icon-button subtle" onClick={() => setModal("group")} aria-label="建立小組"><Icon name="plus" size={16} /></button></div>
            <div className="group-list">
              {groups.length === 0 && <p className="group-empty-hint">尚未加入任何小組</p>}
              {groups.map((group, index) => (
                <button key={group.id} className={`group-option ${activeGroupId === group.id ? "active" : ""}`} onClick={() => setActiveGroupId(group.id)}>
                  <span className={`group-avatar avatar-${index % 3}`}>{group.name.slice(0, 1)}</span><span>{group.name}</span>
                  {activeGroupId === group.id && <span className="group-current-dot" />}
                </button>
              ))}
              <button className="add-category" onClick={() => setModal("group")}><Icon name="plus" size={15} />建立小組</button>
              <button className="add-category" onClick={() => setModal("join")}><Icon name="users" size={15} />用連結加入小組</button>
            </div>
          </section>
        )}

        <div className="sidebar-spacer" />
        <div className="sidebar-tip">
          <span className="tip-icon"><Icon name="sparkles" size={17} /></span>
          <p>讓每一天，都有剛好的安排。</p>
        </div>
        <button className="profile-button">
          <span className="profile-avatar">{profileName.slice(0, 1)}</span>
          <span className="profile-copy"><strong>{profileName}</strong><small>個人規劃者</small></span>
          <Icon name="dots" size={18} />
        </button>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="breadcrumb"><span>工作空間</span><Icon name="chevron" size={14} /><strong>{mode === "group" ? activeGroupName : "個人行事曆"}</strong></div>
          <div className="topbar-actions">
            <ThemeToggle />
            <span className="demo-badge"><span />展示模式</span>
            <button className="icon-button top-icon" aria-label="搜尋"><Icon name="search" /></button>
            <button className="icon-button top-icon notification-button" aria-label="通知"><Icon name="bell" /><i /></button>
            <span className="top-divider" />
            <button className="profile-avatar top-avatar" aria-label="個人設定">{profileName.slice(0, 1)}</button>
            <LogoutButton />
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">{mode === "group" ? "一起安排，剛剛好的相聚" : "把時間留給重要的事"}</div>
              <div className="page-title-row">
                <h1>{mode === "group" ? activeGroupName : "我的行事曆"}<span className="heading-period">.</span></h1>
                {mode === "group" && activeGroup && (
                  <button
                    type="button"
                    className="rename-group-button"
                    onClick={() => { setRenameGroupName(activeGroup.name); setModal("rename-group"); }}
                    aria-label="修改組名"
                    title="修改組名"
                  >
                    <Icon name="pencil" size={16} />
                  </button>
                )}
              </div>
              <p>{mode === "group" ? "成員的個人行程只顯示色塊與「忙碌中」。" : `早安，${profileName}。準備好迎接充實的一週了嗎？`}</p>
            </div>
            <div className="heading-buttons">
              {mode === "group" && activeGroup && <DeleteGroupButton key={activeGroup.id} groupId={activeGroup.id} groupName={activeGroup.name} />}
              {mode === "group" && activeGroup && <button className="button secondary" onClick={copyInvite}><Icon name="copy" size={16} />複製邀請連結</button>}
              {(mode === "personal" || (mode === "group" && activeGroup)) && <button className="button primary" onClick={openEventModal}><Icon name="plus" size={17} />新增行程</button>}
            </div>
          </div>

          <>

          <div className="calendar-toolbar">
            <div className="view-switch" aria-label="行事曆檢視">
              <button
                aria-pressed={calendarView === "week"}
                className={calendarView === "week" ? "view-current" : ""}
                onClick={() => setCalendarView("week")}
                type="button"
              >
                週
              </button>
              <button
                aria-pressed={calendarView === "month"}
                className={calendarView === "month" ? "view-current" : ""}
                onClick={() => setCalendarView("month")}
                type="button"
              >
                月
              </button>
            </div>
            <button
              className="today-button"
              onClick={() => setCalendarAnchorKey(null)}
              type="button"
            >
              今天
            </button>
            <div className="calendar-navigation">
              <button
                aria-label={calendarView === "week" ? "上一週" : "上個月"}
                className="icon-button"
                onClick={() => setCalendarAnchorKey(getDateKey(shiftCalendarDate(anchorDate, calendarView, -1)))}
                type="button"
              >
                <span className="flip-icon"><Icon name="chevron" size={17} /></span>
              </button>
              <span aria-live="polite" className="week-range">
                {calendarView === "week"
                  ? `${dateLabel(dates[0])} — ${dateLabel(dates[6])}`
                  : `${anchorDate.getFullYear()}年${anchorDate.getMonth() + 1}月`}
              </span>
              <button
                aria-label={calendarView === "week" ? "下一週" : "下個月"}
                className="icon-button"
                onClick={() => setCalendarAnchorKey(getDateKey(shiftCalendarDate(anchorDate, calendarView, 1)))}
                type="button"
              >
                <Icon name="chevron" size={17} />
              </button>
            </div>
            <div className="toolbar-spacer" />
            {mode === "group" && activeGroup && <button className="button quiet-button" onClick={() => setCommonAvailabilityOpen(true)}><Icon name="filter" size={16} />檢視共同空檔</button>}
            <button className="icon-button toolbar-filter" aria-label="顯示篩選器" onClick={() => showToast("可使用左側類別篩選行程")}><Icon name="filter" size={17} /></button>
          </div>

          {mode === "group" && activeGroup && (
            <div className="privacy-banner"><span className="privacy-lock">✓</span><span><strong>隱私保護已開啟</strong>　成員的私人行程只會顯示為「忙碌中」</span><button onClick={() => showToast("小組成員的私人行程不會分享標題與類別")}>了解更多</button></div>
          )}

          {mode === "group" && !activeGroup ? (
            <section className="group-empty-state">
              <span className="group-empty-icon"><Icon name="users" size={24} /></span>
              <h2>還沒有加入小組</h2>
              <p>建立小組後，就能和朋友共享行程並尋找共同空檔。</p>
              <button className="button primary" onClick={() => setModal("group")}><Icon name="plus" size={16} />建立小組</button>
              <button className="button secondary" onClick={() => setModal("join")}><Icon name="users" size={16} />用連結加入小組</button>
            </section>
          ) : (
          <>
          {mode === "group" && activeGroup && (
            <section aria-label="小組成員" className="group-members">
              <strong>小組成員 <span>{activeGroup.members.length}</span></strong>
              <div className="member-list">
                {activeGroup.members.map((member) => (
                  <span className="member-chip" key={`${activeGroup.id}-${member.id}`}>
                    <span className="member-avatar" style={{ background: memberNeonColors[member.id], color: "#0a0908", boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 2px 6px rgba(0, 0, 0, 0.35)", fontWeight: 700 }}>{member.name.slice(0, 1)}</span>
                    {member.name}{member.id === currentUserId ? "（我）" : ""}
                  </span>
                ))}
              </div>
              <div
                aria-label="我的忙碌時間分享設定"
                style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto", fontSize: 11 }}
              >
                <span>分享我的忙碌時間</span>
                <button
                  type="button"
                  aria-pressed={shareBusy}
                  onClick={() => void toggleBusySharing()}
                  className={`color-choice ${shareBusy ? "color-selected" : ""}`}
                  style={{
                    borderRadius: 18,
                    padding: "4px 10px",
                    width: "auto",
                    minWidth: 58,
                    height: 28,
                    background: shareBusy ? "var(--group-share-active, #6c9b83)" : "var(--group-share-inactive, #e5e7eb)",
                    color: shareBusy ? "var(--group-share-active-color, #fff)" : "var(--group-share-inactive-color, #555)",
                    border: "none",
                    cursor: "pointer",
                    fontSize: 11,
                  }}
                >
                  {shareBusy ? "已開啟" : "已關閉"}
                </button>
              </div>
              <div aria-label="我的顏色" style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <span style={{ fontSize: 10 }}>我的顏色</span>
                {memberPalette.map((color, index) => {
                  const neon = MEMBER_NEON_PALETTES[house][index % MEMBER_NEON_PALETTES[house].length];
                  const selected = memberColors[currentUserId] === color;
                  return <button type="button" key={color} aria-label={`我的顏色 ${color}`} aria-pressed={selected} className={`color-choice ${selected ? "color-selected" : ""}`} style={{ backgroundColor: neon, borderColor: "#0a0908", width: 20, height: 20, boxShadow: selected ? `0 0 0 2px rgba(255, 255, 255, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.5)` : `0 0 0 1px rgba(255, 255, 255, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.45)` }} onClick={() => chooseMyColor(color)} />;
                })}
              </div>
            </section>
          )}
          <div className="calendar-card">
            <div className="calendar-scroll">
              {calendarView === "week" ? (
              <div aria-label="週行事曆" className="calendar-grid" role="grid">
                <div className="calendar-corner"><span>GMT+8</span></div>
                {dates.map((date) => (
                  <div className={`day-heading ${getDateKey(date) === todayKey ? "is-today" : ""}`} key={getDateKey(date)}>
                    <span>{weekdayLabel(date)}</span><strong>{String(date.getDate()).padStart(2, "0")}</strong>
                    {getDateKey(date) === todayKey && <i />}
                  </div>
                ))}
                <div className="time-column" style={{ height: hours.length * HOUR_HEIGHT }}>
                  {hours.map((hour) => <div className="hour-label" key={hour}>{String(hour).padStart(2, "0")}:00</div>)}
                </div>
                {dates.map((date) => (
                  <div className="day-column" key={getDateKey(date)} style={{ height: hours.length * HOUR_HEIGHT }}>
                    {hours.map((hour) => <div className="hour-cell" key={hour} />)}
                    {layoutLanes(visibleItems.filter((item) => item.date === getDateKey(date))).map(({ item, lane, lanes }) => {
                      const color = itemColor(item, categories, memberNeonColors);
                      return (
                        <button
                          key={item.id}
                          className={`event-card ${item.masked ? "masked-card" : ""} ${item.group ? "group-card" : ""}`}
                          title={item.masked ? `${memberName(item.ownerId)}：忙碌中` : item.title}
                          style={{
                            left: `calc(${(lane / lanes) * 100}% + 2px)`,
                            right: "auto",
                            width: `calc(${100 / lanes}% - 4px)`,
                            top: `${(Math.max(item.start, DAY_START) - DAY_START) * HOUR_HEIGHT + 2}px`,
                            height: `${Math.max((item.end - Math.max(item.start, DAY_START)) * HOUR_HEIGHT - 4, 36)}px`,
                            ...(item.masked
                              ? { backgroundColor: color.softColor, borderLeftColor: color.color }
                              : neonCardStyle(neonColor(item, categories, house))),
                          }}
                          onClick={() => item.masked ? showToast("為保護隱私，不會顯示這段行程的詳細資訊")
                            : item.group ? void removeItem(item) : openEditEvent(item)}
                        >
                          <span className="event-title" style={item.masked ? undefined : { color: `color-mix(in srgb, ${neonColor(item, categories, house)} 72%, #fff)`, textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)" }}>{lockedIds.includes(item.id) ? `🔒 ${item.title}` : item.title}</span>
                          <span className="event-time" style={item.masked ? undefined : { color: "rgba(255, 255, 255, 0.72)", textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)" }}>{formatTime(item.start)} – {formatTime(item.end)}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              ) : (
                <div className="month-grid" role="grid" aria-label="月行事曆">
                  {weekdays.map((day) => (
                    <div className="month-weekday" key={day} role="columnheader">{day}</div>
                  ))}
                  {dates.map((date) => {
                    const dateItems = visibleItems.filter((item) => item.date === getDateKey(date));
                    const isOutsideMonth = date.getMonth() !== anchorDate.getMonth();
                    return (
                      <div
                        aria-label={`${weekdayLabel(date)} ${dateLabel(date)}`}
                        className={`month-day ${isOutsideMonth ? "outside-month" : ""} ${getDateKey(date) === todayKey ? "is-today" : ""}`}
                        key={getDateKey(date)}
                        role="gridcell"
                      >
                        <span className="month-day-number">{date.getDate()}</span>
                        <div className="month-day-events">
                          {dateItems.slice(0, 3).map((item) => (
                            <span
                              className={`month-event ${item.masked ? "masked" : ""} ${item.group ? "group" : ""}`}
                              key={item.id}
                              style={{
                                ...(item.masked
                                  ? { borderLeftColor: itemColor(item, categories, memberNeonColors).color }
                                  : neonCardStyle(neonColor(item, categories, house))),
                              }}
                              title={`${item.title}・${dateLabel(date)} ${String(Math.floor(item.start)).padStart(2, "0")}:${item.start % 1 ? "30" : "00"}`}
                            >
                              {item.title}
                            </span>
                          ))}
                          {dateItems.length > 3 && (
                            <span className="month-more">另有 {dateItems.length - 3} 個行程</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="calendar-footnote"><span><i className="footnote-dot" />共 {visibleItems.length} 個行程</span><span>所有時間皆為台北時間</span></div>
          </div>

          {mode === "personal" && userItems.some((item) => hiddenIds.includes(item.id)) && (
            <button type="button" className="add-category" onClick={() => saveHidden([])}>恢復顯示已隱藏的小組行程（{userItems.filter((item) => hiddenIds.includes(item.id)).length}）</button>
          )}

          <div className="below-calendar">
            <div className="upcoming-title"><span className="upcoming-icon"><Icon name="clock" size={16} /></span><strong>接下來</strong><span>本週值得期待的時刻</span></div>
            <div className="upcoming-items">
              {visibleItems.slice(0, 3).map((item) => (
                <div className="upcoming-item" key={`next-${item.id}`} style={{ ["--neon" as string]: neonColor(item, categories, house) }}><span className="upcoming-dot" style={{ backgroundColor: neonColor(item, categories, house) }} /><span className="upcoming-name" style={{ color: neonColor(item, categories, house) }}>{item.title}</span><span className="upcoming-date">{dateLabel(parseDateKey(item.date))}・{String(Math.floor(item.start)).padStart(2, "0")}:{item.start % 1 ? "30" : "00"}</span></div>
              ))}
            </div>
          </div>
          </>
          )}
          </>
        </div>
      </section>

      {assistantOpen ? (
        <aside className="assistant-panel">
          <div className="assistant-head">
            <div className="assistant-title" style={{ minWidth: 0 }}>
              <span className="assistant-mark" style={{ flexShrink: 0 }}><Icon name="sparkles" size={19} /></span>
              <div style={{ minWidth: 0 }}>
                <strong style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{persona.name}</strong>
                <small style={{ whiteSpace: "nowrap" }}>{TONE_LABELS[persona.tone]}・嚴格 {persona.strictness}/5</small>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <button type="button" className="button secondary" style={{ whiteSpace: "nowrap", padding: "6px 10px" }} onClick={() => { startNewPersonaDraft(); setModal("persona"); }}>人設</button>
              {messages.length > 0 && <button type="button" className="button secondary" style={{ whiteSpace: "nowrap", padding: "6px 10px" }} onClick={clearChat}>清除</button>}
              <button className="icon-button subtle" onClick={() => setAssistantOpen(false)} aria-label="關閉 AI 管家"><Icon name="close" size={18} /></button>
            </div>
          </div>
          <div className="assistant-mode-bar" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11, fontWeight: 650, color: "var(--accent, #5b47c2)" }}>
              目前人設：{persona.name}
            </span>
            <button type="button" className="button secondary" style={{ height: 24, padding: "0 8px", fontSize: 10, whiteSpace: "nowrap" }} onClick={() => { startNewPersonaDraft(); setModal("persona"); }}>
              切換 / 管理
            </button>
          </div>
          <div className="assistant-content">
            <div className="assistant-welcome">
              <div className="welcome-sparkle"><Icon name="sparkles" size={21} /></div>
              <h2>嗨，{profileName}！<br />我是{persona.name}，想安排什麼？</h2>
              <p><strong>今天日期：</strong>{dateLabel(parseDateKey(todayKey))}（{weekdayLabel(parseDateKey(todayKey))}），說「下週幾要做什麼」或「下週幾有空嗎？」都會自動換算。</p>
              <p>支援 MCP 工具排程與考試倒數讀書計畫（{PLAN_MODE_LABELS[planMode]}），確認後才會寫入行事曆並鎖定讀書時段。</p>
              <p><strong>時段怎麼算：</strong>{PERIOD_GUIDE}。沒指定時段時，優先排 08:00 以後。</p>
            </div>
            <McpExecutionCardList
              records={mcpRecords}
              open={mcpTraceOpen}
              onToggle={() => setMcpTraceOpen((open) => !open)}
            />
            {messages.map((message, index) => (
              <div className={index % 2 === 0 ? "chat-user" : "chat-assistant"} key={`${index}-${message}`}>
                {message.split("\n").map((line, lineIndex) => (
                  <div key={lineIndex}>{line || "\u00A0"}</div>
                ))}
              </div>
            ))}
            {proposal && (
              <div className="proposal-card">
                <div className="proposal-heading"><span><Icon name="sparkles" size={16} />排程提案</span><button onClick={() => setProposal(null)} aria-label="取消提案"><Icon name="close" size={15} /></button></div>
                <p className="proposal-note">確認前不會新增行程；送出前會再次檢查時間衝突</p>
                {proposal.map((item, index) => (
                  <div className="proposal-row" key={index}>
                    <span className="proposal-color" style={{ backgroundColor: neonColor(item, categories, house) }} />
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input aria-label="提案標題" className="proposal-input" value={item.title} onChange={(event) => updateProposal(index, { title: event.target.value })} />
                        {item.locked && <span className="lock-badge">🔒 鎖定</span>}
                      </div>
                      <div className="proposal-fields">
                        <input aria-label="提案日期" className="proposal-input" type="date" min={todayKey} value={item.date} onChange={(event) => updateProposal(index, { date: event.target.value })} />
                        {!item.group && <select aria-label="提案類別" className="proposal-input" value={item.category} onChange={(event) => updateProposal(index, { category: event.target.value })}>{categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select>}
                      </div>
                      <div className="proposal-fields">
                        <input aria-label="提案開始時間" className="proposal-input" type="time" value={formatTime(item.start)} onChange={(event) => { if (event.target.value) updateProposal(index, { start: timeToHours(event.target.value) }); }} />
                        <input aria-label="提案結束時間" className="proposal-input" type="time" value={item.end >= 24 ? "00:00" : formatTime(item.end)} onChange={(event) => { if (event.target.value) updateProposal(index, { end: event.target.value === "00:00" ? 24 : timeToHours(event.target.value) }); }} />
                      </div>
                      <small>{item.date ? weekdayLabel(parseDateKey(item.date)) : ""}・{item.date && hasProposalConflict(item) ? "時段有衝突或已過去" : "目前無時間衝突"}</small>
                    </div>
                  </div>
                ))}
                <div className="proposal-actions"><button className="proposal-cancel" onClick={() => setProposal(null)}>取消</button><button className="proposal-cancel" onClick={suggestAnother}>換一個時段</button><button className="proposal-confirm" onClick={confirmProposal}><Icon name="check" size={15} />確認排程</button></div>
              </div>
            )}
            {deleteCandidates && (
              <div className="proposal-card">
                <div className="proposal-heading"><span>要刪除哪一個？</span><button onClick={() => setDeleteCandidates(null)} aria-label="取消刪除"><Icon name="close" size={15} /></button></div>
                {deleteCandidates.map((item) => (
                  <div className="proposal-row" key={item.id}>
                    <span className="proposal-color" style={{ backgroundColor: neonColor(item, categories, house) }} />
                    <div><strong>{item.title}</strong><small>{dateLabel(parseDateKey(item.date))}（{weekdayLabel(parseDateKey(item.date))}）{formatTime(item.start)} – {formatTime(item.end)}・{item.group ? `小組「${groups.find((group) => group.id === item.groupId)?.name ?? ""}」` : item.category}</small></div>
                    <span style={{ display: "grid", gap: 4 }}>
                      {item.group && !hiddenIds.includes(item.id) && <button type="button" className="button secondary" onClick={() => hideFromPersonal(item)}>只對我隱藏</button>}
                      <button type="button" className="button secondary danger" style={{ marginRight: 0 }} onClick={() => removeItem(item)}>{item.group ? "刪除（所有人）" : "刪除"}</button>
                    </span>
                  </div>
                ))}
                {deleteCandidates.length > 1 && (
                  <div className="proposal-actions">
                    <button type="button" className="proposal-cancel" onClick={() => setDeleteCandidates(null)}>取消</button>
                    <button type="button" className="button secondary danger" style={{ marginRight: 0 }} onClick={() => void removeAllCandidates()}>
                      一鍵全部刪除（{deleteCandidates.length} 筆）
                    </button>
                  </div>
                )}
              </div>
            )}
            <div ref={chatEndRef} />
            {quickForm === "study" && (
              <form className="proposal-card" onSubmit={submitQuickStudyForm}>
                <div className="proposal-heading"><span><Icon name="sparkles" size={16} />考試倒數讀書計畫</span><button type="button" onClick={() => setQuickForm(null)} aria-label="關閉表單"><Icon name="close" size={15} /></button></div>
                <div className="proposal-row">
                  <div style={{ width: "100%", display: "grid", gap: 6 }}>
                    <input aria-label="科目名稱" className="proposal-input" value={studySubject} onChange={(e) => setStudySubject(e.target.value)} placeholder="考試科目，例如：作業系統" autoFocus />
                    <div className="proposal-fields">
                      <input aria-label="考試日期" className="proposal-input" type="date" min={todayKey} value={studyExamDate} onChange={(e) => setStudyExamDate(e.target.value)} />
                      <input aria-label="章節數或主題" className="proposal-input" value={studyChapters} onChange={(e) => setStudyChapters(e.target.value)} placeholder="章節數(如 8)或主題" />
                    </div>
                    <div className="proposal-fields">
                      <select aria-label="每次時數" className="proposal-input" value={studySessionHours} onChange={(e) => setStudySessionHours(Number(e.target.value))}>
                        <option value={1}>每次 1 小時</option>
                        <option value={1.5}>每次 1.5 小時</option>
                        <option value={2}>每次 2 小時</option>
                        <option value={3}>每次 3 小時</option>
                      </select>
                      <select aria-label="排程模式" className="proposal-input" value={planMode} onChange={(e) => setPlanMode(e.target.value as PlanMode)}>
                        <option value="chill">爽爽模式</option>
                        <option value="parent">爸媽模式</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="proposal-actions">
                  <button type="button" className="proposal-cancel" onClick={() => setQuickForm(null)}>取消</button>
                  <button type="submit" className="proposal-confirm"><Icon name="check" size={15} />產生讀書計畫</button>
                </div>
              </form>
            )}
            {quickForm === "schedule" && (
              <form className="proposal-card" onSubmit={submitQuickScheduleForm}>
                <div className="proposal-heading"><span><Icon name="sparkles" size={16} />快速排程</span><button type="button" onClick={() => setQuickForm(null)} aria-label="關閉"><Icon name="close" size={15} /></button></div>
                <p className="proposal-note">填寫你要安排的事項，系統會透過 MCP 自動找空檔</p>
                {quickRows.map((row, idx) => (
                  <div className="proposal-row" key={idx}>
                    <div style={{ width: "100%", display: "grid", gap: 5 }}>
                      <div style={{ display: "flex", gap: 4 }}>
                        <input aria-label={`事項 ${idx + 1}`} className="proposal-input" value={row.title} onChange={(e) => setQuickRows((prev) => prev.map((r, i) => i === idx ? { ...r, title: e.target.value } : r))} placeholder={idx === 0 ? "要做的事（例如：英文單字、寫報告）" : "其他事項（選填，例如：慢跑、看電影）"} />
                        {quickRows.length > 1 && <button type="button" className="icon-button subtle" aria-label="移除此列" onClick={() => setQuickRows((prev) => prev.filter((_, i) => i !== idx))}><Icon name="close" size={13} /></button>}
                      </div>
                      <div className="proposal-fields">
                        <input aria-label="日期" className="proposal-input" type="date" min={todayKey} value={row.date} onChange={(e) => setQuickRows((prev) => prev.map((r, i) => i === idx ? { ...r, date: e.target.value } : r))} />
                        <select aria-label="時段" className="proposal-input" value={row.period} onChange={(e) => setQuickRows((prev) => prev.map((r, i) => i === idx ? { ...r, period: e.target.value } : r))}>
                          <option value="上午">上午</option>
                          <option value="下午">下午</option>
                          <option value="晚上">晚上</option>
                          <option value="不限">不限</option>
                        </select>
                        <select aria-label="時數" className="proposal-input" value={row.duration} onChange={(e) => setQuickRows((prev) => prev.map((r, i) => i === idx ? { ...r, duration: Number(e.target.value) } : r))}>
                          <option value={0.5}>0.5 小時</option>
                          <option value={1}>1 小時</option>
                          <option value={1.5}>1.5 小時</option>
                          <option value={2}>2 小時</option>
                          <option value={3}>3 小時</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ))}
                <div className="proposal-actions">
                  <button type="button" className="proposal-cancel" onClick={() => setQuickRows((prev) => [...prev, { title: "", date: prev[0]?.date || todayKey, period: "下午", duration: 1 }])}>＋ 新增一列</button>
                  <button type="submit" className="proposal-confirm"><Icon name="check" size={15} />產生排程提案</button>
                </div>
              </form>
            )}
            {quickForm === "availability" && (
              <form className="proposal-card" onSubmit={submitQuickAvailabilityForm}>
                <div className="proposal-heading"><span><Icon name="sparkles" size={16} />查詢可用空檔</span><button type="button" onClick={() => setQuickForm(null)} aria-label="關閉"><Icon name="close" size={15} /></button></div>
                <div className="proposal-row">
                  <div style={{ width: "100%", display: "grid", gap: 6 }}>
                    <div className="proposal-fields">
                      <select aria-label="查詢日期範圍" className="proposal-input" value={availScope} onChange={(e) => setAvailScope(e.target.value as typeof availScope)}>
                        <option value="today">今天</option>
                        <option value="tomorrow">明天</option>
                        <option value="this-week">本週</option>
                        <option value="next-week">下週</option>
                        <option value="this-month">本月</option>
                        <option value="next-month">下個月</option>
                        <option value="this-year">今年</option>
                        <option value="next-year">明年</option>
                      </select>
                      <select aria-label="時段偏好" className="proposal-input" value={availPeriod} onChange={(e) => setAvailPeriod(e.target.value)}>
                        <option value="不限">全天時段</option>
                        <option value="上午">上午</option>
                        <option value="下午">下午</option>
                        <option value="晚上">晚上</option>
                      </select>
                      <select aria-label="需要時數" className="proposal-input" value={availDuration} onChange={(e) => setAvailDuration(Number(e.target.value))}>
                        <option value={0.5}>0.5 小時</option>
                        <option value={1}>1 小時</option>
                        <option value={1.5}>1.5 小時</option>
                        <option value={2}>2 小時</option>
                        <option value={3}>3 小時</option>
                        <option value={4}>4 小時</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="proposal-actions">
                  <button type="button" className="proposal-cancel" onClick={() => setQuickForm(null)}>取消</button>
                  <button type="submit" className="proposal-confirm"><Icon name="check" size={15} />查詢空檔</button>
                </div>
              </form>
            )}
            <div className="suggestions">
              <span>快速開始</span>
              <button type="button" onClick={openQuickStudyForm}>考試倒數讀書計畫 <Icon name="arrow" size={14} /></button>
              <button type="button" onClick={openQuickScheduleForm}>安排學習與休息 <Icon name="arrow" size={14} /></button>
              <button type="button" onClick={openQuickAvailabilityForm}>查詢本週可用空檔 <Icon name="arrow" size={14} /></button>
            </div>
          </div>
          <form className="assistant-input-area" onSubmit={sendMessage}>
            <label className="sr-only" htmlFor="assistant-prompt">輸入排程需求</label>
            <textarea id="assistant-prompt" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="輸入你想安排的事情…" rows={2} />
            <div className="input-bottom"><span>Enter 換行・點擊右側箭頭送出</span><button type="submit" disabled={!draft.trim()} aria-label="送出訊息"><Icon name="arrow" size={17} /></button></div>
          </form>
          <div className="assistant-disclaimer">AI 提案僅供參考，確認後才會加入行事曆</div>
        </aside>
      ) : (
        <button className="assistant-fab" onClick={() => setAssistantOpen(true)}><Icon name="sparkles" size={18} />AI 管家</button>
      )}

      {modal && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-header">
              <div><div className="modal-eyebrow">{modal === "event" ? "留一段時間給自己" : modal === "category" ? "整理你的生活節奏" : modal === "persona" ? "打造專屬時間夥伴" : modal === "rename-group" ? "管理小組資訊" : "把朋友聚在一起"}</div><h2 id="modal-title">{modal === "event" ? (editingEventId ? "編輯行程" : "新增行程") : modal === "category" ? (editingCategoryId ? "編輯類別" : "新增類別") : modal === "persona" ? "管理與自訂 AI 人設" : modal === "rename-group" ? "修改小組名稱" : modal === "join" ? "加入小組" : "建立小組"}</h2></div>
              <button className="icon-button subtle" onClick={() => setModal(null)} aria-label="關閉"><Icon name="close" /></button>
            </div>
            {modal === "event" && (
              <form className="modal-form" onSubmit={saveEvent}>
                <label>行程標題<input autoFocus value={eventTitle} onChange={(event) => setEventTitle(event.target.value)} placeholder="例如：準備設計提案" /></label>
                {(mode === "personal" || editingEventId) && <label>類別<select value={eventCategory} onChange={(event) => setEventCategory(event.target.value)}>{categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select></label>}
                <label>日期<input aria-label="日期" type="date" min={editingEventId ? undefined : todayKey} value={eventDay} onChange={(event) => {
                  const selectedDate = event.target.value;
                  setEventDay(selectedDate);
                  if (selectedDate === todayKey && isPastSchedule(selectedDate, timeToHours(eventStart))) {
                    const suggestedTimes = getSuggestedEventTimes(selectedDate, todayKey);
                    setEventStart(suggestedTimes.start);
                    if (timeToMinutes(eventEnd) <= timeToMinutes(suggestedTimes.start)) {
                      setEventEnd(suggestedTimes.end);
                    }
                  }
                }} /></label>
                <div className="form-time-row"><label>開始時間<input type="time" value={eventStart} onChange={(event) => {
                  const start = event.target.value;
                  setEventStart(start);
                  if (eventEnd !== "00:00" && timeToMinutes(eventEnd) <= timeToMinutes(start)) {
                    const endMinutes = Math.min(timeToMinutes(start) + 60, 23 * 60 + 59);
                    setEventEnd(`${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`);
                  }
                }} /></label><label>結束時間<input type="time" value={eventEnd} onChange={(event) => setEventEnd(event.target.value)} /></label></div>
                <p className="modal-description">可安排 06:00 到 24:00；結束時間填 00:00（上午 12:00）代表晚上 12 點。</p>
                <div className="modal-actions">{editingEventId && <button type="button" className="button secondary danger" onClick={deleteEvent}>刪除行程</button>}<button type="button" className="button secondary" onClick={() => setModal(null)}>取消</button><button type="submit" className="button primary">儲存行程</button></div>
              </form>
            )}
            {modal === "category" && (
              <form className="modal-form" onSubmit={saveCategory}>
                <label>類別名稱<input autoFocus value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="例如：運動、社團" /></label>
                <div className="color-picker-label">選擇代表色彩</div>
                <div className="color-picker">{categoryPalette.map((color, index) => <button type="button" aria-label={`選擇色彩 ${color}`} aria-pressed={categoryColor === color} className={`color-choice neon-choice ${categoryColor === color ? "color-selected" : ""}`} style={{
                  backgroundColor: neonColors[index],
                  borderColor: "#0a0908",
                  boxShadow: categoryColor === color
                    ? `0 0 0 2px rgba(255, 255, 255, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.5)`
                    : `0 0 0 1px rgba(255, 255, 255, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.45)`,
                }} onClick={() => setCategoryColor(color)} key={color} />)}</div>
                <div className="modal-actions">{editingCategoryId && <button type="button" className="button secondary danger" onClick={deleteCategory}>刪除類別</button>}<button type="button" className="button secondary" onClick={() => setModal(null)}>取消</button><button type="submit" className="button primary">儲存類別</button></div>
              </form>
            )}
            {modal === "join" && (
              <form className="modal-form" onSubmit={joinByLink}>
                <p className="modal-description">請朋友在他的小組按「複製邀請連結」，再貼到這裡。</p>
                <label>邀請連結<input autoFocus value={joinLink} onChange={(event) => setJoinLink(event.target.value)} placeholder="貼上邀請連結" /></label>
                <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setModal(null)}>取消</button><button type="submit" className="button primary">加入小組</button></div>
              </form>
            )}
            {modal === "persona" && (
              <div className="modal-form" style={{ gap: 14 }}>
                <form className="modal-form" onSubmit={savePersonaSettings}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <strong style={{ fontSize: 13 }}>{editingPersonaId ? "編輯人設" : "1. 建立新人設"}</strong>
                    {editingPersonaId && (
                      <button type="button" className="button secondary" style={{ padding: "3px 8px", fontSize: 10 }} onClick={startNewPersonaDraft}>
                        改為新增人設
                      </button>
                    )}
                  </div>
                  <label>
                    先幫他取名字
                    <input autoFocus value={personaDraft.name} onChange={(event) => setPersonaDraft((prev) => ({ ...prev, name: event.target.value }))} placeholder="例如：猴子管家、學霸夥伴" />
                  </label>
                  <label>
                    寫下他的人設（可自訂或點下方選項）
                    <textarea
                      rows={2}
                      value={personaDraft.description ?? ""}
                      onChange={(event) => setPersonaDraft((prev) => ({ ...prev, description: event.target.value }))}
                      placeholder="例如：講話像活潑的朋友，會一直提醒我不要拖延，但也會鼓勵我！"
                      style={{ width: "100%", padding: 8, borderRadius: 8, border: "1px solid var(--border)", fontSize: 12 }}
                    />
                  </label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {[
                      { label: "溫柔鼓勵", tone: "warm" as PersonaTone, strictness: 2 as const, desc: "語氣溫柔體貼，會在忙碌時給予鼓勵與貼心提醒。", catchphrase: "慢慢來沒關係，我們一起完成！" },
                      { label: "元氣夥伴", tone: "energetic" as PersonaTone, strictness: 3 as const, desc: "充滿活力又像朋友一樣，陪你一起衝刺進度。", catchphrase: "衝啊！今天也要元氣滿滿！" },
                      { label: "冷靜秘書", tone: "professional" as PersonaTone, strictness: 3 as const, desc: "條理分明、精準有效率，專注於時間最佳配置。", catchphrase: "已為您完成排程規劃。" },
                      { label: "嚴格督導", tone: "strict" as PersonaTone, strictness: 5 as const, desc: "絕不允許拖延，嚴格把關每一段讀書與工作進度。", catchphrase: "專心做事，不准偷懶！" },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="button secondary"
                        style={{ padding: "4px 9px", fontSize: 10 }}
                        onClick={() => setPersonaDraft((prev) => ({
                          ...prev,
                          tone: preset.tone,
                          strictness: preset.strictness,
                          description: preset.desc,
                          catchphrase: prev.catchphrase || preset.catchphrase,
                        }))}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label>語氣
                      <select value={personaDraft.tone} onChange={(event) => setPersonaDraft((prev) => ({ ...prev, tone: event.target.value as PersonaTone }))}>
                        {(Object.keys(TONE_LABELS) as PersonaTone[]).map((toneKey) => (
                          <option key={toneKey} value={toneKey}>{TONE_LABELS[toneKey]}</option>
                        ))}
                      </select>
                    </label>
                    <label>口頭禪
                      <input value={personaDraft.catchphrase} onChange={(event) => setPersonaDraft((prev) => ({ ...prev, catchphrase: event.target.value }))} placeholder="選填" />
                    </label>
                  </div>
                  <label>嚴格程度（{personaDraft.strictness} / 5）
                    <input type="range" min={1} max={5} value={personaDraft.strictness} onChange={(event) => setPersonaDraft((prev) => ({ ...prev, strictness: Number(event.target.value) as 1 | 2 | 3 | 4 | 5 }))} />
                  </label>
                  <div className="modal-actions">
                    <button type="submit" className="button primary">{editingPersonaId ? "確認更新" : "確認新增"}</button>
                  </div>
                </form>

                <div style={{ display: "grid", gap: 8, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                  <strong style={{ fontSize: 13 }}>2. 選擇人設（先前自訂與系統原本人設）</strong>
                  <div style={{ display: "grid", gap: 6, maxHeight: 165, overflowY: "auto" }}>
                    {personaStore.personas.map((item) => {
                      const isActive = item.id === personaStore.activeId;
                      return (
                        <div key={item.id} className={`persona-list-item ${isActive ? "is-active" : ""}`}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <strong style={{ fontSize: 12 }}>{item.name}</strong>
                              {item.isDefault && <span style={{ fontSize: 9, color: "#888895" }}>系統預設</span>}
                              {isActive && <span className="persona-active-badge">使用中</span>}
                            </div>
                            <small style={{ color: "#7e808d", fontSize: 10 }}>
                              {TONE_LABELS[item.tone]}・嚴格 {item.strictness}/5{item.description ? `・${item.description}` : ""}
                            </small>
                          </div>
                          <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                            {!isActive && <button type="button" className="button secondary" style={{ padding: "3px 8px", fontSize: 10 }} onClick={() => selectPersona(item.id)}>選擇</button>}
                            <button type="button" className="button secondary" style={{ padding: "3px 8px", fontSize: 10 }} onClick={() => editSavedPersona(item)}>編輯</button>
                            {!item.isDefault && <button type="button" className="button secondary danger" style={{ padding: "3px 8px", fontSize: 10, marginRight: 0 }} onClick={() => removePersona(item.id)}>刪除</button>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <small style={{ color: "#888895", fontSize: 10 }}>刪除人設後，與該人設的所有聊天紀錄仍會完整保留。</small>
                </div>
              </div>
            )}
            {modal === "rename-group" && activeGroup && (
              <form className="modal-form" onSubmit={renameActiveGroup}>
                <label>新的小組名稱<input autoFocus value={renameGroupName} onChange={(event) => setRenameGroupName(event.target.value)} placeholder="輸入新的小組名稱" maxLength={MAX_GROUP_NAME_LENGTH} /><small>最多 {MAX_GROUP_NAME_LENGTH} 個字</small></label>
                <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setModal(null)}>取消</button><button type="submit" className="button primary">儲存名稱</button></div>
              </form>
            )}
            {modal === "group" && (
              <form className="modal-form" onSubmit={createGroup}>
                <p className="modal-description">建立小組後就能和朋友共享行程，一起找到適合大家的時間。</p>
                <label>小組名稱<input autoFocus aria-describedby="group-name-hint" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="例如：週末登山夥伴" maxLength={MAX_GROUP_NAME_LENGTH} /><small id="group-name-hint">最多 {MAX_GROUP_NAME_LENGTH} 個字；建立後可按「複製邀請連結」邀請朋友。</small></label>
                <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setModal(null)}>取消</button><button type="submit" className="button primary">建立小組</button></div>
              </form>
            )}
          </section>
        </div>
      )}

      {commonAvailabilityOpen && activeGroup && (
        <CommonAvailabilityMatrix
          busyRangesByDay={groupBusyRangesByDay}
          days={weekDates.map((date) => `${weekdayLabel(date)} ${dateLabel(date)}`)}
          onClose={() => setCommonAvailabilityOpen(false)}
        />
      )}

      {toast && <div role="status" className="toast"><span className="toast-check"><Icon name="check" size={14} /></span>{toast}</div>}
    </main>
  );
}