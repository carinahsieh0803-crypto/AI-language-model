import { NextResponse } from "next/server";
import {
  runGeminiButlerLoop,
  type ExternalServerWithTools,
} from "@/lib/ai-gemini";
import { DEFAULT_AI_PERSONA, normalizePersona, type AiPersona } from "@/lib/ai-persona";
import { assertServerEgressSafe } from "@/lib/mcp/ssrf-server";
import type { McpExecutionContext, McpScheduleEvent } from "@/lib/mcp/types";
import type { BusyByDate, PlanMode, StudySession } from "@/lib/study-plan";
import { getAuthenticatedUserId } from "@/lib/supabase/server";

type ButlerApiRequest = {
  apiKey?: string;
  message?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  persona?: Partial<AiPersona>;
  planMode?: PlanMode;
  context?: {
    nowIso?: string;
    viewDateKeys?: string[];
    categoryNames?: string[];
    busyByDate?: BusyByDate;
    events?: McpScheduleEvent[];
    studySessions?: StudySession[];
    completedStudyIds?: string[];
  };
  externalServers?: ExternalServerWithTools[];
  confirmedDecisions?: Record<string, boolean>;
};

const MAX_MESSAGE_LEN = 4000;
const MAX_EVENTS_LEN = 500;
const MAX_EXTERNAL_SERVERS = 10;

export async function POST(request: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    return NextResponse.json(
      { mode: "error", error: "請先登入後再使用 AI 管家。" },
      { status: 401 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ mode: "error", error: "請求 JSON 格式不正確" }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ mode: "error", error: "請求內容必須為 JSON 物件" }, { status: 400 });
  }

  const body = rawBody as ButlerApiRequest;
  if (typeof body.message !== "string" || !body.message.trim()) {
    return NextResponse.json({ mode: "error", error: "請輸入對話內容" }, { status: 400 });
  }
  const message = body.message.trim().slice(0, MAX_MESSAGE_LEN);

  let resolvedNow = new Date();
  if (body.context?.nowIso !== undefined) {
    if (typeof body.context.nowIso !== "string") {
      return NextResponse.json({ mode: "error", error: "時間參數格式無效" }, { status: 400 });
    }
    const parsedDate = new Date(body.context.nowIso);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json({ mode: "error", error: "時間參數格式無效" }, { status: 400 });
    }
    resolvedNow = parsedDate;
  }

  const requestOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return undefined;
    }
  })();

  const safeExternalServers: ExternalServerWithTools[] = [];
  if (Array.isArray(body.externalServers)) {
    for (const item of body.externalServers.slice(0, MAX_EXTERNAL_SERVERS)) {
      if (!item || typeof item !== "object" || !item.server || typeof item.server !== "object") continue;
      if (!item.server.enabled || typeof item.server.url !== "string") continue;
      try {
        await assertServerEgressSafe(item.server.url, requestOrigin);
        safeExternalServers.push({
          server: item.server,
          tools: Array.isArray(item.tools) ? item.tools.slice(0, 50) : [],
        });
      } catch {
        // Drop servers blocked by SSRF policy
      }
    }
  }

  try {
    const ctx: McpExecutionContext = {
      now: resolvedNow,
      viewDateKeys: Array.isArray(body.context?.viewDateKeys)
        ? body.context.viewDateKeys.filter((k): k is string => typeof k === "string").slice(0, 60)
        : undefined,
      categoryNames: Array.isArray(body.context?.categoryNames)
        ? body.context.categoryNames.filter((k): k is string => typeof k === "string").slice(0, 50)
        : undefined,
      busyByDate: body.context?.busyByDate && typeof body.context.busyByDate === "object"
        ? body.context.busyByDate
        : undefined,
      events: Array.isArray(body.context?.events)
        ? body.context.events.slice(0, MAX_EVENTS_LEN)
        : undefined,
      studySessions: Array.isArray(body.context?.studySessions)
        ? body.context.studySessions.slice(0, 200)
        : undefined,
      completedStudyIds: Array.isArray(body.context?.completedStudyIds)
        ? body.context.completedStudyIds.filter((id): id is string => typeof id === "string").slice(0, 200)
        : undefined,
    };

    const result = await runGeminiButlerLoop({
      apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      message,
      history: Array.isArray(body.history) ? body.history.slice(-16) : undefined,
      persona: normalizePersona(body.persona ?? DEFAULT_AI_PERSONA),
      planMode: body.planMode === "parent" ? "parent" : "chill",
      context: ctx,
      externalServers: safeExternalServers,
      confirmedDecisions:
        body.confirmedDecisions && typeof body.confirmedDecisions === "object" && !Array.isArray(body.confirmedDecisions)
          ? body.confirmedDecisions
          : undefined,
      allowedLocalDemoOrigin: requestOrigin,
    });

    return NextResponse.json(result);
  } catch (error) {
    const isKnownFriendly = error instanceof Error && (
      error.message.includes("Gemini API")
      || error.message.includes("逾時")
      || error.message.includes("金鑰")
    );
    const safeMsg = isKnownFriendly ? error.message : "AI 管家暫時無法處理請求，請稍後再試。";
    return NextResponse.json({ mode: "error", error: safeMsg }, { status: 500 });
  }
}
