import { isDeleteRequest } from "./ai-butler";
import {
  isAvailabilityFollowUp,
  isAvailabilityQuestion,
  parseAvailabilityDuration,
} from "./ai-scheduling";
import { formatReplyWithPersona, DEFAULT_AI_PERSONA, type AiPersona } from "./ai-persona";
import { getDateKey, parseDateKey, shiftCalendarDate } from "./calendar";
import type { McpClient } from "./mcp/client";
import type {
  McpExecutionRecord,
  McpScheduleEvent,
  McpToolDefinition,
} from "./mcp/types";
import type { PlanMode, StudySession } from "./study-plan";

export type ParsedStudyRequest = {
  subject: string;
  examDateKey: string;
  topics: string[];
  chapterCount?: number;
  mode?: PlanMode;
  sessionHours?: number;
};

export type ButlerProposalItem = {
  title: string;
  category: string;
  date: string;
  start: number;
  end: number;
  locked?: boolean;
};

export type ButlerAgentResponse = {
  reply: string;
  discoveredTools: McpToolDefinition[];
  toolRecords: McpExecutionRecord[];
  proposals?: ButlerProposalItem[];
  studyPlanMeta?: {
    subject: string;
    examDateKey: string;
    mode: PlanMode;
    totalHours: number;
    sessions: StudySession[];
  };
  deleteCandidates?: McpScheduleEvent[];
  availabilityResult?: {
    dateKeys: string[];
    durationHours: number;
    isGroupQuery: boolean;
    periodLabel: string;
    slots: Array<{ date: string; start: number; end: number }>;
  };
  usedDefaultDuration?: boolean;
};

const ZH_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseSimpleCount(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw in ZH_DIGITS) return ZH_DIGITS[raw];
  if (raw.includes("十")) {
    const [tens, ones] = raw.split("十");
    return (tens ? (ZH_DIGITS[tens] ?? 1) : 1) * 10 + (ones ? (ZH_DIGITS[ones] ?? 0) : 0);
  }
  return 0;
}

function resolveExamDateKey(month: number, day: number, now: Date): string | null {
  const today = parseDateKey(getDateKey(now));
  let candidate = new Date(today.getFullYear(), month - 1, day, 12);
  if (candidate.getMonth() !== month - 1 || candidate.getDate() !== day) {
    return null;
  }
  if (today.getTime() - candidate.getTime() > 180 * 86_400_000) {
    candidate = new Date(today.getFullYear() + 1, month - 1, day, 12);
  }
  return getDateKey(candidate);
}

export function isStudyPlanRequest(text: string): boolean {
  return /讀書計畫|讀書計劃|複習計畫|複習計劃|考前|要考|考試/.test(text)
    && (/(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})/.test(text) || /章|主題|範圍/.test(text));
}

export function parseStudyPlanInstruction(
  text: string,
  defaultMode: PlanMode = "chill",
  now = new Date(),
): { ok: true; data: ParsedStudyRequest } | { ok: false; reply: string } {
  const normalized = text.normalize("NFKC");

  const dateMatch = normalized.match(/(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})\s*[日號]?/);
  if (!dateMatch) {
    return { ok: false, reply: "請告訴我考試日期（例如「12/18」），我才能幫你倒數排程。" };
  }
  const examDateKey = resolveExamDateKey(Number(dateMatch[1]), Number(dateMatch[2]), now);
  if (!examDateKey) {
    return { ok: false, reply: `沒有 ${dateMatch[1]}/${dateMatch[2]} 這個日期，請確認考試日期。` };
  }

  let mode: PlanMode = defaultMode;
  if (/爸媽模式|嚴格模式|盡早|趕快念/.test(normalized)) mode = "parent";
  if (/爽爽模式|輕鬆模式|平均分散/.test(normalized)) mode = "chill";

  let sessionHours: number | undefined;
  const sessionMatch = normalized.match(/每次\s*(\d+(?:\.\d+)?)\s*(?:小時|hr|h)/i);
  if (sessionMatch) {
    sessionHours = Number(sessionMatch[1]);
  }

  const chapterMatch = normalized.match(/(?:總共|共|有)?\s*(\d+|[一二兩三四五六七八九十]+)\s*章/);
  const chapterCount = chapterMatch ? parseSimpleCount(chapterMatch[1]) : 0;

  // 嘗試擷取明確列出的主題（例如「範圍有極限、微分、積分」）
  const topicListMatch = normalized.match(/(?:章節|主題|範圍)(?:有|是|包含|為)?[:：]?\s*([^。;]+?)(?=[，,](?:\s*(?:用|以|採|幫我|請|安排|排|每次))|[。;]|$)/);
  const topics = topicListMatch
    ? topicListMatch[1]
      .split(/[、,，]/)
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && !/^(?:用|以|採).*(?:模式|排)/.test(s) && !/^(?:幫我|安排|排讀書|排複習)/.test(s))
    : [];

  // 擷取科目名稱：優先找「考<科目>」
  let subject = "";
  const examSubjectMatch = normalized.match(/(?:要考|考)\s*([^，,。.；;\d]+?)(?=[，,。.；;\s]|總共|共|有|$)/);
  if (examSubjectMatch) {
    subject = examSubjectMatch[1]
      .replace(/^(?:的|科目)/, "")
      .replace(/(?:的)?(?:讀書計畫|讀書計劃|複習計畫|複習計劃|考試)$/, "")
      .trim();
  }
  if (!subject) {
    const planSubjectMatch = normalized.match(/安排\s*([^，,。.；;]+?)(?:的)?(?:讀書計畫|讀書計劃|複習計畫|複習計劃)/);
    if (planSubjectMatch) subject = planSubjectMatch[1].trim();
  }
  if (!subject) {
    return { ok: false, reply: "請告訴我考試科目名稱（例如「12/18 要考作業系統，共 8 章」）。" };
  }

  if (topics.length === 0 && chapterCount <= 0) {
    return { ok: false, reply: `請問「${subject}」總共有幾章，或有哪些複習主題呢？` };
  }

  return {
    ok: true,
    data: {
      subject,
      examDateKey,
      topics,
      chapterCount: chapterCount > 0 ? chapterCount : undefined,
      mode,
      sessionHours,
    },
  };
}

export async function runButlerWithMcp(options: {
  text: string;
  mcpClient: McpClient;
  persona?: AiPersona;
  planMode?: PlanMode;
  now?: Date;
  viewDateKeys?: string[];
  isGroupMode?: boolean;
  activeGroupId?: string | null;
  activeGroupName?: string | null;
  lastAvailabilityQuery?: {
    dateKeys: string[];
    durationHours: number;
    groupId: string | null;
    groupName: string | null;
    isGroupQuery: boolean;
    periodLabel: string;
  } | null;
}): Promise<ButlerAgentResponse> {
  const persona = options.persona ?? DEFAULT_AI_PERSONA;
  const now = options.now ?? new Date();
  const text = options.text.trim();
  const toolRecords: McpExecutionRecord[] = [];

  // 1. MCP 動態探索：透過 tools/list 取得可用工具
  const discoveredTools = await options.mcpClient.listTools();
  const hasTool = (name: string) => discoveredTools.some((tool) => tool.name === name);

  // 2. 判斷意圖並選擇對應的 MCP 工具
  if (isDeleteRequest(text) && hasTool("find_events_to_delete")) {
    const { result, record } = await options.mcpClient.callTool("find_events_to_delete", {
      query: text,
    });
    toolRecords.push(record);
    const candidates = (result.structuredContent?.candidates as McpScheduleEvent[] | undefined) ?? [];
    const baseReply = candidates.length > 0
      ? "找到下面的行程。小組行程可選「只對我隱藏」或「刪除（所有人）」。"
      : "找不到符合的行程。可以說行程名稱或日期，例如「刪除釣魚」或「取消下週三的讀書」。";
    return {
      reply: formatReplyWithPersona(baseReply, persona, { isError: candidates.length === 0 }),
      discoveredTools,
      toolRecords,
      deleteCandidates: candidates,
    };
  }

  if (/今天.*(?:幾月幾號|幾月幾日|日期|星期幾)|現在.*日期/.test(text) && hasTool("get_current_date")) {
    const { result, record } = await options.mcpClient.callTool("get_current_date", {});
    toolRecords.push(record);
    const baseReply = result.content[0]?.text ?? "";
    return {
      reply: formatReplyWithPersona(baseReply, persona),
      discoveredTools,
      toolRecords,
    };
  }

  if (/讀書進度|複習進度|念完多少|進度如何/.test(text) && hasTool("analyze_study_progress")) {
    const { result, record } = await options.mcpClient.callTool("analyze_study_progress", {});
    toolRecords.push(record);
    return {
      reply: formatReplyWithPersona(result.content[0]?.text ?? "", persona, { isError: Boolean(result.isError) }),
      discoveredTools,
      toolRecords,
    };
  }

  if (/有什麼行程|有什麼安排|行程表|課表|查.*行程|看.*行程|行事曆有|今天要幹嘛|明天要幹嘛/.test(text) && hasTool("list_events")) {
    let dateKeys: string[] | undefined;
    if (/今天|今日/.test(text)) {
      dateKeys = [getDateKey(now)];
    } else if (/明天/.test(text)) {
      const t = new Date(now);
      t.setDate(t.getDate() + 1);
      dateKeys = [getDateKey(t)];
    } else if (/下週|下周/.test(text)) {
      const nextMonday = shiftCalendarDate(now, "week", 1);
      const day = nextMonday.getDay();
      const offsetToMonday = day === 0 ? -6 : 1 - day;
      nextMonday.setDate(nextMonday.getDate() + offsetToMonday);
      dateKeys = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(nextMonday);
        d.setDate(nextMonday.getDate() + i);
        return getDateKey(d);
      });
    } else if (/本週|這週|本周|這周/.test(text)) {
      dateKeys = options.viewDateKeys;
    }

    const { result, record } = await options.mcpClient.callTool("list_events", {
      ...(dateKeys ? { dateKeys } : {}),
    });
    toolRecords.push(record);
    return {
      reply: formatReplyWithPersona(result.content[0]?.text ?? "", persona),
      discoveredTools,
      toolRecords,
    };
  }

  const isFollowUp = Boolean(options.lastAvailabilityQuery) && isAvailabilityFollowUp(text);
  if ((isAvailabilityQuestion(text) || isFollowUp) && hasTool("find_available_slots")) {
    const needsGroup = isFollowUp
      ? options.lastAvailabilityQuery!.isGroupQuery
      : Boolean(options.isGroupMode) || /小組|大家|成員|共同/.test(text);

    if (needsGroup && !options.activeGroupId && !options.lastAvailabilityQuery?.groupId) {
      return {
        reply: formatReplyWithPersona("請先選擇或建立小組，我才能查詢大家的共同空檔。", persona, { isError: true }),
        discoveredTools,
        toolRecords,
      };
    }

    const durationHours = isFollowUp
      ? options.lastAvailabilityQuery!.durationHours
      : parseAvailabilityDuration(text);
    if (durationHours === null) {
      return {
        reply: formatReplyWithPersona("查詢時長必須大於 0 小時且不可超過一天，請調整後再試。", persona, { isError: true }),
        discoveredTools,
        toolRecords,
      };
    }

    const nextWeekRequested = /下週|下周/.test(text);
    const baseWeekKeys = options.viewDateKeys ?? [];
    let dateKeys: string[];
    if (isFollowUp) {
      dateKeys = options.lastAvailabilityQuery!.dateKeys;
    } else if (nextWeekRequested) {
      const nextMonday = shiftCalendarDate(now, "week", 1);
      const day = nextMonday.getDay();
      const offsetToMonday = day === 0 ? -6 : 1 - day;
      nextMonday.setDate(nextMonday.getDate() + offsetToMonday);
      dateKeys = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(nextMonday);
        d.setDate(nextMonday.getDate() + i);
        return getDateKey(d);
      });
    } else {
      dateKeys = baseWeekKeys;
    }

    const periodLabel = isFollowUp
      ? options.lastAvailabilityQuery!.periodLabel
      : nextWeekRequested ? "下週" : "本週";

    const { result, record } = await options.mcpClient.callTool("find_available_slots", {
      dateKeys,
      durationHours,
    });
    toolRecords.push(record);
    const slots = (result.structuredContent?.slots as Array<{ date: string; start: number; end: number }> | undefined) ?? [];

    return {
      reply: formatReplyWithPersona(result.content[0]?.text ?? "", persona, { isError: slots.length === 0 }),
      discoveredTools,
      toolRecords,
      availabilityResult: {
        dateKeys,
        durationHours,
        isGroupQuery: needsGroup,
        periodLabel,
        slots,
      },
    };
  }

  // 3. 考試倒數讀書計畫 -> 呼叫 MCP create_study_plan
  if (isStudyPlanRequest(text) && hasTool("create_study_plan")) {
    const parsed = parseStudyPlanInstruction(text, options.planMode ?? "chill", now);
    if (!parsed.ok) {
      return {
        reply: formatReplyWithPersona(parsed.reply, persona, { isError: true }),
        discoveredTools,
        toolRecords,
      };
    }

    const { result, record } = await options.mcpClient.callTool("create_study_plan", {
      subject: parsed.data.subject,
      examDateKey: parsed.data.examDateKey,
      topics: parsed.data.topics,
      chapterCount: parsed.data.chapterCount,
      mode: parsed.data.mode ?? options.planMode ?? "chill",
      sessionHours: parsed.data.sessionHours,
    });
    toolRecords.push(record);

    if (result.isError) {
      return {
        reply: formatReplyWithPersona(result.content[0]?.text ?? "無法產生讀書計畫。", persona, { isError: true }),
        discoveredTools,
        toolRecords,
      };
    }

    const sessions = (result.structuredContent?.sessions as StudySession[] | undefined) ?? [];
    const mode = (result.structuredContent?.mode as PlanMode | undefined) ?? parsed.data.mode ?? "chill";
    const totalHours = Number(result.structuredContent?.totalHours ?? 0);
    const proposals: ButlerProposalItem[] = sessions.map((session) => ({
      title: session.title,
      category: session.category,
      date: session.dateKey,
      start: session.start,
      end: session.end,
      locked: true,
    }));

    const baseReply = `${result.content[0]?.text ?? ""} 請確認以下排程提案，確認後才會寫入行事曆並鎖定讀書時段。`;
    return {
      reply: formatReplyWithPersona(baseReply, persona),
      discoveredTools,
      toolRecords,
      proposals,
      studyPlanMeta: {
        subject: parsed.data.subject,
        examDateKey: parsed.data.examDateKey,
        mode,
        totalHours,
        sessions,
      },
    };
  }

  // 4. 一般自然語言排程 -> 先判斷是否有排程意圖，避免純閒聊或無效輸入產生誤報的 MCP 錯誤
  const hasScheduleSignal = /安排|排程|排入|排|預留|新增|加入|找|明天|後天|大後天|今天|今日|今晚|明早|明晚|週|周|星期|禮拜|每天|每日|天天|凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|晚間|小時|分鐘|鐘頭|\d{1,2}\s*(?:[:：]\d{2}|點|月|\/)/.test(text);
  if (!hasScheduleSignal) {
    return {
      reply: formatReplyWithPersona(
        "我可以幫你排行程、安排考試倒數讀書計畫或查空檔。例如「下週三下午排 2 小時複習微積分」或「我 12/18 要考作業系統，共 8 章，幫我安排讀書計畫」。",
        persona,
      ),
      discoveredTools,
      toolRecords,
    };
  }

  if (hasTool("schedule_tasks")) {
    const { result, record } = await options.mcpClient.callTool("schedule_tasks", {
      text,
      mode: options.planMode ?? "chill",
    });
    toolRecords.push(record);

    if (result.isError) {
      return {
        reply: formatReplyWithPersona(result.content[0]?.text ?? "無法安排排程。", persona, { isError: true }),
        discoveredTools,
        toolRecords,
      };
    }

    const proposals = (result.structuredContent?.proposals as ButlerProposalItem[] | undefined) ?? [];
    const usedDefaultDuration = Boolean(result.structuredContent?.usedDefaultDuration);
    const baseReply = `我整理了排程提案${usedDefaultDuration ? "（沒說時長的先排 1 小時）" : ""}，確認前不會新增到行事曆。`;

    return {
      reply: formatReplyWithPersona(baseReply, persona),
      discoveredTools,
      toolRecords,
      proposals,
      usedDefaultDuration,
    };
  }

  return {
    reply: formatReplyWithPersona("目前沒有可用的排程工具，請稍後再試。", persona, { isError: true }),
    discoveredTools,
    toolRecords,
  };
}
