import { findEventsToDelete, planFromMessage } from "../ai-butler";
import { findAvailableScheduleSlots, getCurrentDateReply } from "../ai-scheduling";
import { getDateKey, isValidDateKey, parseDateKey } from "../calendar";
import { isValidDuration, isValidTimeRange, type TimeRange } from "../schedules";
import {
  analyzeStudyProgress,
  applyStudySessionChange,
  canScheduleEntertainment,
  createStudyPlan,
  getEntertainmentBlockedMessage,
  getStudyPlanFailureMessage,
  PLAN_STRATEGY_LABELS,
  type BusyByDate,
  type PlanMode,
  type StudySession,
} from "../study-plan";
import { McpServer } from "./server";
import type { McpExecutionContext, McpToolCallResult } from "./types";

const MAX_CHAPTER_COUNT = 100;
const MAX_DATE_KEYS = 90;

function resolveNow(raw?: Date | string | number): Date {
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;
  if (typeof raw === "string" || typeof raw === "number") {
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date();
}

function buildBusyByDate(context: McpExecutionContext): BusyByDate {
  const map: BusyByDate = Object.create(null);
  if (context.busyByDate && typeof context.busyByDate === "object") {
    for (const [key, ranges] of Object.entries(context.busyByDate)) {
      if (!isValidDateKey(key) || !Array.isArray(ranges)) continue;
      map[key] = ranges.filter((r) => r && isValidTimeRange(r));
    }
    return map;
  }
  for (const event of Array.isArray(context.events) ? context.events : []) {
    if (!event || event.masked) continue;
    if (typeof event.date !== "string" || !isValidDateKey(event.date)) continue;
    if (!isValidTimeRange({ start: event.start, end: event.end })) continue;
    (map[event.date] ??= []).push({ start: event.start, end: event.end });
  }
  return map;
}

function defaultBusyFor(context: McpExecutionContext): (dateKey: string) => TimeRange[][] {
  if (typeof context.busyFor === "function") return context.busyFor;
  const byDate = buildBusyByDate(context);
  return (dateKey: string) => [Object.hasOwn(byDate, dateKey) ? byDate[dateKey] : []];
}

function okResult(text: string, structuredContent?: Record<string, unknown>): McpToolCallResult {
  return {
    content: [{ type: "text", text }],
    structuredContent,
  };
}

function errorResult(text: string, structuredContent?: Record<string, unknown>): McpToolCallResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
    structuredContent,
  };
}

export function createRiriMcpServer() {
  const server = new McpServer({ name: "riri-schedule-mcp", version: "1.0.0" });

  server.registerTool(
    {
      name: "create_study_plan",
      description: "建立考試倒數讀書計畫，支援平均分散排程與優先安排讀書兩種策略，自動排除既有行事曆衝突並將讀書時段標記為鎖定。",
      inputSchema: {
        type: "object",
        properties: {
          subject: { type: "string", description: "考試科目名稱，例如：作業系統" },
          examDateKey: { type: "string", description: "考試日期（YYYY-MM-DD）" },
          topics: {
            type: "array",
            description: "複習章節或主題列表",
            items: { type: "string" },
          },
          chapterCount: { type: "integer", description: "若未提供 topics，可指定總章節數（例如 8）" },
          mode: {
            type: "string",
            enum: ["chill", "parent"],
            description: "讀書計畫策略：chill（平均分散）或 parent（優先安排讀書）",
          },
          sessionHours: { type: "number", description: "每次複習時數（預設 1 小時）" },
          maxHoursPerDay: { type: "number", description: "每日最多複習時數（預設 4 小時）" },
        },
        required: ["subject", "examDateKey"],
      },
    },
    (args, context) => {
      const subject = String(args.subject ?? "").trim();
      const examDateKey = String(args.examDateKey ?? "").trim();
      const mode: PlanMode = args.mode === "parent" ? "parent" : "chill";
      const rawTopics = Array.isArray(args.topics)
        ? args.topics.map((item) => String(item).trim()).filter(Boolean).slice(0, MAX_CHAPTER_COUNT)
        : [];
      const rawChapterCount = Number(args.chapterCount);
      if (args.chapterCount !== undefined && (!Number.isFinite(rawChapterCount) || rawChapterCount > MAX_CHAPTER_COUNT)) {
        return errorResult(`章節數量必須為 1 到 ${MAX_CHAPTER_COUNT} 之間的有效整數。`, { reason: "invalid-chapter-count" });
      }
      const chapterCount = Number.isFinite(rawChapterCount) && rawChapterCount > 0
        ? Math.min(Math.floor(rawChapterCount), MAX_CHAPTER_COUNT)
        : 0;
      const topics = rawTopics.length > 0
        ? rawTopics
        : Array.from({ length: chapterCount }, (_, index) => `第 ${index + 1} 章`);

      const sessionHours = typeof args.sessionHours === "number" && Number.isFinite(args.sessionHours)
        ? args.sessionHours
        : undefined;
      const maxHoursPerDay = typeof args.maxHoursPerDay === "number" && Number.isFinite(args.maxHoursPerDay)
        ? args.maxHoursPerDay
        : undefined;
      const busyByDate = buildBusyByDate(context);
      const now = resolveNow(context.now);

      const result = createStudyPlan(
        {
          subject,
          mode,
          examDateKey,
          topics,
          sessionHours,
          maxHoursPerDay,
        },
        busyByDate,
        now,
      );

      if (!result.success) {
        const message = getStudyPlanFailureMessage(result.reason, result.shortfallHours);
        return errorResult(message, {
          reason: result.reason,
          shortfallHours: result.shortfallHours ?? null,
        });
      }

      return okResult(
        result.shortfallHours
          ? `已用「${PLAN_STRATEGY_LABELS[mode]}」先為「${subject}」安排 ${result.sessions.length} 筆倒數複習時段（共 ${result.totalHours} 小時），期限內還缺 ${result.shortfallHours} 小時；確認後才會寫入。`
          : `已用「${PLAN_STRATEGY_LABELS[mode]}」為「${subject}」產生 ${result.sessions.length} 筆倒數複習時段（共 ${result.totalHours} 小時，皆為鎖定狀態）。`,
        {
          subject,
          examDateKey,
          mode,
          modeLabel: PLAN_STRATEGY_LABELS[mode],
          totalHours: result.totalHours,
          shortfallHours: result.shortfallHours ?? 0,
          sessions: result.sessions,
        },
      );
    },
  );

  server.registerTool(
    {
      name: "modify_study_session",
      description: "修改已鎖定的考試複習時段；若時段已鎖定且未經使用者明確確認，會回傳需要確認的錯誤。",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "要修改的複習時段 ID" },
          dateKey: { type: "string", description: "新的日期（YYYY-MM-DD）" },
          start: { type: "number", description: "新的開始時間（小時，例如 14 或 14.5）" },
          end: { type: "number", description: "新的結束時間（小時）" },
          examDateKey: { type: "string", description: "考試日期（YYYY-MM-DD）" },
          userConfirmed: { type: "boolean", description: "使用者是否已明確確認修改鎖定時段" },
        },
        required: ["sessionId", "dateKey", "start", "end", "examDateKey"],
      },
    },
    (args, context) => {
      const sessions: StudySession[] = context.studySessions ?? [];
      const sessionId = String(args.sessionId ?? "");
      const dateKey = String(args.dateKey ?? "");
      const start = Number(args.start);
      const end = Number(args.end);
      const examDateKey = String(args.examDateKey ?? "");
      const userConfirmed = args.userConfirmed === true;

      try {
        const updated = applyStudySessionChange(
          sessions,
          sessionId,
          { dateKey, start, end },
          {
            examDateKey,
            userConfirmed,
            busyByDate: buildBusyByDate(context),
          },
        );
        return okResult("已更新複習時段。", { sessions: updated });
      } catch (error) {
        const code = error instanceof Error ? error.message : "UNKNOWN";
        const friendly: Record<string, string> = {
          NOT_FOUND: "找不到指定的複習時段。",
          VALIDATION_ERROR: "新的時間區間無效。",
          EXAM_DATE_FIXED: "考試日期固定，複習時段不可移到考試當天或之後。",
          NEEDS_CONFIRMATION: "此複習時段已鎖定，必須經過使用者明確確認才能修改。",
          CONFLICT: "新的時段與其他行程衝突。",
        };
        return errorResult(friendly[code] ?? code, { code });
      }
    },
  );

  server.registerTool(
    {
      name: "check_entertainment_allowed",
      description: "檢查指定時段是否允許安排娛樂行程（優先安排讀書策略會要求先完成排在之後的讀書進度）。",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["chill", "parent"], description: "讀書計畫人設" },
          dateKey: { type: "string", description: "候選娛樂日期（YYYY-MM-DD）" },
          start: { type: "number", description: "候選開始時間" },
          end: { type: "number", description: "候選結束時間" },
        },
        required: ["mode", "dateKey", "start", "end"],
      },
    },
    (args, context) => {
      const mode: PlanMode = args.mode === "parent" ? "parent" : "chill";
      const dateKey = String(args.dateKey ?? "").trim();
      const start = Number(args.start);
      const end = Number(args.end);
      if (!isValidDateKey(dateKey) || !isValidTimeRange({ start, end }) || start < 0 || end > 24) {
        return errorResult("請提供有效的日期（YYYY-MM-DD）與時間區間。");
      }
      const candidate = { dateKey, start, end };
      const check = canScheduleEntertainment(
        mode,
        context.studySessions ?? [],
        context.completedStudyIds ?? [],
        candidate,
      );
      if (!check.allowed) {
        return errorResult(getEntertainmentBlockedMessage(check.blockingTitles), {
          allowed: false,
          reason: check.reason,
          blockingTitles: check.blockingTitles,
        });
      }
      return okResult("可以安排這個娛樂時段。", { allowed: true });
    },
  );

  server.registerTool(
    {
      name: "analyze_study_progress",
      description: "分析目前鎖定複習時段的完成進度與逾期狀況。",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
    (_args, context) => {
      const summary = analyzeStudyProgress(
        context.studySessions ?? [],
        context.completedStudyIds ?? [],
        resolveNow(context.now),
      );
      return okResult(
        `已完成 ${summary.completedHours} / ${summary.totalHours} 小時，剩餘 ${summary.remainingHours} 小時${summary.onTrack ? "，進度正常" : `，有 ${summary.overdueSessions.length} 個逾期時段`}。`,
        summary,
      );
    },
  );

  server.registerTool(
    {
      name: "schedule_tasks",
      description: "解析自然語言排程指令，檢查個人或小組行事曆空檔並產生排程提案。",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "使用者的自然語言排程需求" },
          mode: { type: "string", enum: ["chill", "parent"], description: "若使用優先安排讀書策略，會檢查娛樂時段限制" },
        },
        required: ["text"],
      },
    },
    (args, context) => {
      const text = String(args.text ?? "").slice(0, 4000);
      const now = resolveNow(context.now);
      const todayKey = getDateKey(now);
      const viewDateKeys = context.viewDateKeys && context.viewDateKeys.length > 0
        ? context.viewDateKeys
        : Array.from({ length: 7 }, (_, i) => {
          const d = parseDateKey(todayKey);
          d.setDate(d.getDate() + i);
          return getDateKey(d);
        });

      const mode: PlanMode = args.mode === "parent" ? "parent" : "chill";
      const checkParentEntertainmentBlock = (proposals: Array<{ category: string; date: string; start: number; end: number }>) => {
        if (mode !== "parent" || (context.studySessions?.length ?? 0) === 0) return null;
        const entertainmentItems = proposals.filter((item) => item.category === "娛樂");
        for (const entertainment of entertainmentItems) {
          const check = canScheduleEntertainment(
            mode,
            context.studySessions ?? [],
            context.completedStudyIds ?? [],
            { dateKey: entertainment.date, start: entertainment.start, end: entertainment.end },
          );
          if (!check.allowed) {
            return errorResult(getEntertainmentBlockedMessage(check.blockingTitles), {
              blockedByParentMode: true,
              blockingTitles: check.blockingTitles,
            });
          }
        }
        return null;
      };

      const result = planFromMessage(text, {
        viewDateKeys,
        busyFor: defaultBusyFor(context),
        fixedBusyFor: typeof context.fixedBusyFor === "function" ? context.fixedBusyFor : undefined,
        categoryNames: context.categoryNames,
        defaultTitle: context.defaultTitle,
        now,
      });

      if (!result.success) {
        if (mode === "parent" && (context.studySessions?.length ?? 0) > 0) {
          const unblockedPlan = planFromMessage(text, {
            viewDateKeys,
            busyFor: () => [[]],
            categoryNames: context.categoryNames,
            defaultTitle: context.defaultTitle,
            now,
          });
          if (unblockedPlan.success) {
            const blockedError = checkParentEntertainmentBlock(unblockedPlan.proposals);
            if (blockedError) return blockedError;
          }
        }
        return errorResult(result.reply);
      }

      const blockedError = checkParentEntertainmentBlock(result.proposals);
      if (blockedError) return blockedError;

      return okResult(
        `已產生 ${result.proposals.length} 筆排程提案。`,
        {
          proposals: result.proposals,
          usedDefaultDuration: result.usedDefaultDuration,
        },
      );
    },
  );

  server.registerTool(
    {
      name: "find_available_slots",
      description: "查詢個人或小組在指定日期範圍內符合連續時長需求的可用空檔。",
      inputSchema: {
        type: "object",
        properties: {
          dateKeys: { type: "array", items: { type: "string" }, description: "要查詢的日期陣列（YYYY-MM-DD）" },
          durationHours: { type: "number", description: "需要的連續時數" },
        },
        required: ["dateKeys", "durationHours"],
      },
    },
    (args, context) => {
      const rawDateKeys = Array.isArray(args.dateKeys) ? args.dateKeys.map(String) : [];
      const dateKeys = [...new Set(rawDateKeys.filter(isValidDateKey))].slice(0, MAX_DATE_KEYS);
      const durationHours = Number(args.durationHours ?? 1);
      if (!isValidDuration(durationHours)) {
        return errorResult("查詢時長必須大於 0 且不超過 24 小時。");
      }
      const busyFn = defaultBusyFor(context);
      const busyRangesByDate = Object.fromEntries(dateKeys.map((key) => [key, busyFn(key)]));
      const slots = findAvailableScheduleSlots(dateKeys, busyRangesByDate, durationHours, resolveNow(context.now));
      return okResult(
        slots.length > 0 ? `找到 ${slots.length} 個可用時段。` : "找不到符合條件的空檔。",
        {
          slots,
          dateKeys,
          durationHours,
          isGroupQuery: Boolean(args.isGroupQuery),
          periodLabel: typeof args.periodLabel === "string" ? args.periodLabel : "",
        },
      );
    },
  );

  server.registerTool(
    {
      name: "find_events_to_delete",
      description: "依關鍵字、日期或時段搜尋行事曆上符合刪除條件的候選行程（不直接刪除）。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "使用者的刪除描述" },
        },
        required: ["query"],
      },
    },
    (args, context) => {
      const query = String(args.query ?? "").slice(0, 4000);
      const items = (Array.isArray(context.events) ? context.events : [])
        .filter((item) => item && !item.masked && typeof item.title === "string" && typeof item.date === "string");
      const found = findEventsToDelete(query, items, resolveNow(context.now));
      return okResult(
        found.length > 0 ? `找到 ${found.length} 筆符合的行程。` : "找不到符合的行程。",
        { candidates: found },
      );
    },
  );

  server.registerTool(
    {
      name: "get_current_date",
      description: "取得目前的日期與星期幾。",
      inputSchema: { type: "object", properties: {} },
    },
    (_args, context) => {
      const reply = getCurrentDateReply(resolveNow(context.now));
      return okResult(reply, { reply });
    },
  );

  server.registerTool(
    {
      name: "list_events",
      description: "查詢使用者目前行事曆上的行程，可依日期範圍或關鍵字篩選。",
      inputSchema: {
        type: "object",
        properties: {
          dateKeys: { type: "array", items: { type: "string" }, description: "要篩選的日期陣列（YYYY-MM-DD）" },
          keyword: { type: "string", description: "標題或類別關鍵字" },
        },
      },
    },
    (args, context) => {
      const dateKeys = Array.isArray(args.dateKeys)
        ? [...new Set(args.dateKeys.map(String).filter(isValidDateKey))].slice(0, MAX_DATE_KEYS)
        : null;
      const keyword = typeof args.keyword === "string" ? args.keyword.trim() : "";
      const keywordLower = keyword.toLocaleLowerCase();
      const fallbackKeyword = keywordLower.endsWith("課") && keywordLower.length >= 2 ? keywordLower.slice(0, -1) : "";
      const matchesKeyword = (title: string, category?: string) => {
        if (!keywordLower) return true;
        const titleLower = title.toLocaleLowerCase();
        const catLower = category?.toLocaleLowerCase() ?? "";
        if (titleLower.includes(keywordLower) || catLower.includes(keywordLower)) return true;
        if (fallbackKeyword && (titleLower.includes(fallbackKeyword) || catLower.includes(fallbackKeyword))) return true;
        return false;
      };
      const events = (Array.isArray(context.events) ? context.events : [])
        .filter((item) => item && !item.masked && typeof item.title === "string" && typeof item.date === "string")
        .filter((item) => !dateKeys || dateKeys.length === 0 || dateKeys.includes(item.date))
        .filter((item) => matchesKeyword(item.title, item.category))
        .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);

      const formatHour = (h: number) => {
        if (!Number.isFinite(h) || h < 0) return "--:--";
        const mins = Math.round(h * 60);
        return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
      };

      let summary: string;
      if (events.length === 0) {
        summary = keyword ? `沒有「${keyword}」行程。` : "這個範圍內目前沒有任何行程。";
      } else if (keyword && dateKeys && dateKeys.length > 1) {
        const orderedDates = [...new Set(dateKeys)].sort();
        const hasMissingDate = orderedDates.some((d) => !events.some((e) => e.date === d));
        if (hasMissingDate) {
          const lines: string[] = [];
          for (const date of orderedDates.slice(0, 14)) {
            const dayEvents = events.filter((e) => e.date === date);
            if (dayEvents.length === 0) {
              lines.push(`• ${date}｜沒有「${keyword}」行程`);
            } else {
              for (const e of dayEvents) {
                lines.push(`• ${e.date} ${formatHour(e.start)}–${formatHour(e.end)}｜${e.title}`);
              }
            }
          }
          const extraDates = orderedDates.length > 14 ? `\n（其餘 ${orderedDates.length - 14} 天已省略）` : "";
          summary = `共有 ${events.length} 個行程：\n${lines.join("\n")}${extraDates}`;
        } else {
          summary = `共有 ${events.length} 個行程：\n${events.slice(0, 8).map((e) => `• ${e.date} ${formatHour(e.start)}–${formatHour(e.end)}｜${e.title}`).join("\n")}${events.length > 8 ? `\n（另有 ${events.length - 8} 筆行程）` : ""}`;
        }
      } else {
        summary = `共有 ${events.length} 個行程：\n${events.slice(0, 8).map((e) => `• ${e.date} ${formatHour(e.start)}–${formatHour(e.end)}｜${e.title}`).join("\n")}${events.length > 8 ? `\n（另有 ${events.length - 8} 筆行程）` : ""}`;
      }

      return okResult(summary, { events });
    },
  );

  return server;
}
