export type PersonaTone = "warm" | "energetic" | "professional" | "strict";

export type AiPersona = {
  name: string;
  tone: PersonaTone;
  catchphrase: string;
  strictness: 1 | 2 | 3 | 4 | 5;
};

export const TONE_LABELS: Record<PersonaTone, string> = {
  warm: "溫柔親切",
  energetic: "元氣滿滿",
  professional: "沉穩專業",
  strict: "嚴格督促",
};

export const DEFAULT_AI_PERSONA: AiPersona = {
  name: "日日管家",
  tone: "warm",
  catchphrase: "日日進步一點點！",
  strictness: 3,
};

export function personaStorageKey(userId: string) {
  return `butler-persona:${userId}`;
}

export function normalizePersona(raw: Partial<AiPersona> | null | undefined): AiPersona {
  const name = raw?.name?.trim() || DEFAULT_AI_PERSONA.name;
  const tone: PersonaTone = raw?.tone && raw.tone in TONE_LABELS ? raw.tone : DEFAULT_AI_PERSONA.tone;
  const catchphrase = typeof raw?.catchphrase === "string"
    ? raw.catchphrase.trim()
    : DEFAULT_AI_PERSONA.catchphrase;
  const rawStrict = Number(raw?.strictness ?? DEFAULT_AI_PERSONA.strictness);
  const strictness = Math.min(5, Math.max(1, Math.round(Number.isFinite(rawStrict) ? rawStrict : 3))) as 1 | 2 | 3 | 4 | 5;
  return { name, tone, catchphrase, strictness };
}

export function loadAiPersona(userId: string): AiPersona {
  if (!userId || typeof window === "undefined") return DEFAULT_AI_PERSONA;
  try {
    const raw = window.localStorage.getItem(personaStorageKey(userId));
    if (!raw) return DEFAULT_AI_PERSONA;
    return normalizePersona(JSON.parse(raw) as Partial<AiPersona>);
  } catch {
    return DEFAULT_AI_PERSONA;
  }
}

export function saveAiPersona(userId: string, persona: AiPersona): AiPersona {
  const normalized = normalizePersona(persona);
  if (userId && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(personaStorageKey(userId), JSON.stringify(normalized));
    } catch {
      // 忽略無法寫入瀏覽器儲存空間的情況
    }
  }
  return normalized;
}

export function formatReplyWithPersona(
  baseReply: string,
  persona: AiPersona,
  options?: { isError?: boolean; includeCatchphrase?: boolean },
): string {
  const clean = baseReply.trim();
  if (!clean) return clean;

  const prefixByTone: Record<PersonaTone, string> = {
    warm: "",
    energetic: "收到！",
    professional: `[${persona.name}] `,
    strict: options?.isError ? `[${persona.name} 提醒] ` : `[${persona.name} 督導] `,
  };

  let strictSuffix = "";
  if (persona.strictness >= 4 && !options?.isError) {
    strictSuffix = persona.strictness === 5
      ? " 請務必按時完成，不要拖延。"
      : " 記得照著進度執行喔。";
  } else if (persona.strictness <= 2 && options?.isError) {
    strictSuffix = " 沒關係，我們再調整看看！";
  }

  const catchphrase = options?.includeCatchphrase !== false && persona.catchphrase
    ? ` ${persona.catchphrase}`
    : "";

  return `${prefixByTone[persona.tone]}${clean}${strictSuffix}${catchphrase}`.trim();
}
