import { describe, expect, it } from "vitest";
import { findEventsToDelete, planFromMessage } from "../../lib/ai-butler";
import { parseStudyPlanInstruction, resolveTargetDateKeys, runButlerWithMcp } from "../../lib/ai-butler-agent";
import { normalizeGeminiContents, sanitizeGeminiParameters } from "../../lib/ai-gemini";
import { deleteSavedPersona, normalizePersona } from "../../lib/ai-persona";
import { isAvailabilityQuestion, parseAvailabilityDuration } from "../../lib/ai-scheduling";
import { getDateKey, isValidDateKey, parseDateKey, shiftCalendarDate } from "../../lib/calendar";
import { formatDateLabel, formatWeekdayLabel, translate } from "../../lib/i18n";
import { buildInviteLink, clearPendingInvite, getPendingInvite, rememberInviteFromUrl } from "../../lib/invite";
import { InProcessMcpTransport, McpClient } from "../../lib/mcp/client";
import {
  isPrivateOrReservedIp,
  parseSseEvents,
  sanitizeCustomHeaders,
  validateServerEgressUrl,
} from "../../lib/mcp/external";
import { createRiriMcpServer } from "../../lib/mcp/tools";
import {
  commitConfirmedProposals,
  findAvailableRanges,
  hasTimeConflict,
  isPastSchedule,
  viewScheduleForMember,
} from "../../lib/schedules";
import {
  applyStudySessionChange,
  createStudyPlan,
  getEntertainmentBlockedMessage,
} from "../../lib/study-plan";

describe("Stability & Security Hardening (100-Environment Regression Matrix)", () => {
  describe("1. ReDoS, Infinite Recursion & Resource Exhaustion DoS Guards", () => {
    it("handles pathological ReDoS input in linear time (< 50ms)", () => {
      const payload = "幫我安排".repeat(30) + "X";
      const started = performance.now();
      const res = planFromMessage(payload, {
        viewDateKeys: ["2026-12-17"],
        busyFor: () => [[]],
        now: new Date(2026, 11, 17, 10, 0),
      });
      const elapsed = performance.now() - started;
      expect(elapsed).toBeLessThan(50);
      expect(typeof res.success).toBe("boolean");
    });

    it("does not recurse infinitely when defaultTitle strips to empty", () => {
      const res = planFromMessage("明天下午 2 點", {
        viewDateKeys: ["2026-12-17"],
        busyFor: () => [[]],
        defaultTitle: "時間",
        now: new Date(2026, 11, 17, 10, 0),
      });
      expect(res.success).toBe(false);
    });

    it("caps extreme day-count prompts in resolveTargetDateKeys", () => {
      const resolved = resolveTargetDateKeys("未來 9999999 天有空嗎", new Date(2026, 11, 17, 10, 0));
      expect(resolved.dateKeys?.length).toBeLessThanOrEqual(365);
    });

    it("rejects excessive chapterCount and caps far-future examDateKey without OOM", async () => {
      const server = createRiriMcpServer();
      const hugeChapter = await server.callTool(
        "create_study_plan",
        { subject: "OS", examDateKey: "2026-12-30", chapterCount: 1e9 },
        { now: new Date(2026, 11, 17, 10, 0) },
      );
      expect(hugeChapter.isError).toBe(true);

      const farExam = createStudyPlan(
        { subject: "OS", examDateKey: "9999-12-31", topics: ["Ch1", "Ch2"] },
        {},
        new Date(2026, 11, 17, 10, 0),
      );
      expect(farExam.success).toBe(true);
      if (farExam.success) {
        expect(farExam.sessions).toHaveLength(3);
      }
    });
  });

  describe("2. SSRF, Header Injection & MCP Protocol Hardening", () => {
    it("blocks loopback, private IPv4/IPv6, cloud metadata, and decimal/hex IP literals", () => {
      const blocked = [
        "http://127.0.0.1:8080/mcp",
        "http://localhost:3000/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://10.0.0.1/mcp",
        "http://172.16.5.4/mcp",
        "http://192.168.1.1/mcp",
        "http://[::1]:3000/mcp",
        "http://[::ffff:127.0.0.1]/mcp",
        "http://2130706433/mcp",
        "http://0x7f000001/mcp",
        "https://user:pass@mcp.example.com/sse",
      ];
      for (const url of blocked) {
        expect(validateServerEgressUrl(url).ok, `Expected ${url} to be blocked`).toBe(false);
      }
      expect(validateServerEgressUrl("https://mcp.example.com/v1").ok).toBe(true);
      expect(
        validateServerEgressUrl("http://localhost:3000/api/mcp/demo", "http://localhost:3000").ok,
      ).toBe(true);
      expect(
        validateServerEgressUrl("http://localhost:3000/api/mcp", "http://localhost:3000").ok,
      ).toBe(false);
      expect(isPrivateOrReservedIp("::ffff:7f00:1")).toBe(true);
      expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
    });

    it("sanitizes forbidden, CRLF-injected, and prototype-polluting headers", () => {
      const cleaned = sanitizeCustomHeaders({
        Authorization: "Bearer safe-token",
        Host: "evil.internal",
        Cookie: "session=steal",
        "Content-Type": "text/plain",
        "Mcp-Session-Id": "hijack",
        "Metadata-Flavor": "Google",
        "X-Injected": "ok\r\nX-Evil: 1",
        "X-Good-Header": "value-123",
      });
      expect(cleaned).toEqual({
        Authorization: "Bearer safe-token",
        "X-Good-Header": "value-123",
      });
    });

    it("parses SSE events with CR/CRLF endings and single leading space preservation", () => {
      const events = parseSseEvents("event: message\r\ndata:  indented\r\r\nevent: endpoint\rdata: /post");
      expect(events).toEqual([
        { event: "message", data: " indented" },
        { event: "endpoint", data: "/post" },
      ]);
    });

    it("handles null JSON-RPC, prototype keys, and ISO string context.now safely", async () => {
      const server = createRiriMcpServer();
      const nullRpc = await server.handleJsonRpc(null as unknown as never);
      expect(nullRpc.error?.code).toBe(-32600);

      const dateRes = await server.callTool(
        "get_current_date",
        {},
        { now: "2026-12-17T10:00:00.000Z" as unknown as Date },
      );
      expect(dateRes.isError).toBeUndefined();
      expect(dateRes.content[0].text).toContain("2026");

      const protoRes = await server.callTool(
        "find_available_slots",
        { dateKeys: ["toString", "2026-12-20"], durationHours: 1 },
        {
          now: new Date(2026, 11, 17, 10, 0),
          events: [{ id: "e1", title: "x", category: "學習", date: "__proto__", start: 9, end: 10 }],
        },
      );
      expect(protoRes.isError).toBeUndefined();
      expect(protoRes.structuredContent?.dateKeys).toEqual(["2026-12-20"]);
      expect(protoRes.structuredContent?.durationHours).toBe(1);
    });

    it("rejects non-boolean userConfirmed string 'false' and invalid dates in modify_study_session", async () => {
      const server = createRiriMcpServer();
      const locked = [{
        id: "s1",
        title: "OS：Ch1",
        category: "學習" as const,
        dateKey: "2026-12-20",
        start: 10,
        end: 12,
        locked: true,
      }];
      const bypassAttempt = await server.callTool(
        "modify_study_session",
        {
          sessionId: "s1",
          dateKey: "2026-12-21",
          start: 10,
          end: 12,
          examDateKey: "2026-12-25",
          userConfirmed: "false",
        },
        { studySessions: locked },
      );
      expect(bypassAttempt.isError).toBe(true);
      expect(bypassAttempt.structuredContent?.code).toBe("NEEDS_CONFIRMATION");

      expect(() =>
        applyStudySessionChange(
          locked,
          "s1",
          { dateKey: "2026-02-31", start: 10, end: 12 },
          { examDateKey: "2026-12-25", userConfirmed: true },
        ),
      ).toThrow("VALIDATION_ERROR");
    });

    it("rejects NaN ranges in check_entertainment_allowed", async () => {
      const server = createRiriMcpServer();
      const res = await server.callTool("check_entertainment_allowed", {
        mode: "parent",
        dateKey: "2026-12-20",
        start: Number.NaN,
        end: 12,
      });
      expect(res.isError).toBe(true);
    });
  });

  describe("3. Calendar, Timezone, Floating-Point & Scheduling Integrity", () => {
    it("prevents intra-batch time conflicts and invalid ranges in commitConfirmedProposals", () => {
      expect(() =>
        commitConfirmedProposals([], [
          { title: "A", category: "學習", day: 1, start: 10, end: 12 },
          { title: "B", category: "工作", day: 1, start: 11, end: 13 },
        ]),
      ).toThrow("CONFLICT");

      expect(() =>
        commitConfirmedProposals([], [
          { title: "Invalid", category: "學習", day: 1, start: 14, end: 12 },
        ]),
      ).toThrow("VALIDATION_ERROR");
    });

    it("preserves exact-fit 20-min and 40-min floating-point slots", () => {
      const gap40 = findAvailableRanges(
        [{ start: 6, end: 13 + 20 / 60 }, { start: 14, end: 24 }],
        { start: 6, end: 24 },
        40 / 60,
      );
      expect(gap40).toHaveLength(1);

      const gap20 = findAvailableRanges(
        [{ start: 6, end: 10 + 20 / 60 }, { start: 10 + 40 / 60, end: 24 }],
        { start: 6, end: 24 },
        20 / 60,
      );
      expect(gap20).toHaveLength(1);
    });

    it("blocks privacy leakage when owner is no longer a group member", () => {
      const res = viewScheduleForMember(
        { id: "e1", title: "秘密行程", category: "娛樂", publicToGroup: true },
        "member-b",
        "departed-owner",
        ["member-a", "member-b"],
      );
      expect(res).toBeNull();
    });

    it("validates dates strictly without rollover and guards NaN in calendar & schedule helpers", () => {
      expect(isValidDateKey("2026-02-31")).toBe(false);
      expect(isValidDateKey("2028-02-29")).toBe(true);
      expect(isValidDateKey("2027-02-29")).toBe(false);
      expect(Number.isNaN(parseDateKey("2026-02-31").getTime())).toBe(true);
      expect(getDateKey(new Date("invalid"))).toBe("");
      expect(isPastSchedule("2026-12-20", Number.NaN, new Date(2026, 11, 17, 10, 0))).toBe(true);
      expect(hasTimeConflict({ start: 10, end: 10 }, [{ start: 9, end: 11 }])).toBe(false);
      expect(shiftCalendarDate(new Date(2026, 2, 8, 0, 0), "week", 1).getHours()).toBe(12);
    });

    it("fixes Feb 29 leap-year exam parsing on non-leap and leap years", () => {
      const upcomingLeap = parseStudyPlanInstruction("2/29 考微積分，共 4 章", "chill", new Date(2027, 9, 1, 10, 0));
      expect(upcomingLeap.ok).toBe(true);
      if (upcomingLeap.ok) {
        expect(upcomingLeap.data.examDateKey).toBe("2028-02-29");
      }

      const invalidNextYear = parseStudyPlanInstruction("2/29 考微積分，共 4 章", "chill", new Date(2028, 9, 1, 10, 0));
      expect(invalidNextYear.ok).toBe(false);
    });

    it("schedules future-start multi-day repeats starting on the specified future date", () => {
      const res = planFromMessage("下週一起連續 3 天早上 9 點跑步", {
        viewDateKeys: ["2026-12-17"],
        busyFor: () => [[]],
        now: new Date(2026, 11, 17, 10, 0), // Thu Dec 17 -> Next Mon is Dec 21
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.proposals.map((p) => p.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
      }
    });

    it("handles midnight rollover (23:30) for daily repeat plans without failing", () => {
      const res = planFromMessage("今天起連續 3 天早上 9 點跑步", {
        viewDateKeys: ["2026-12-17"],
        busyFor: () => [[]],
        now: new Date(2026, 11, 17, 23, 30),
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.proposals.every((p) => p.date >= "2026-12-18")).toBe(true);
      }
    });

    it("parses cross-period time ranges and ISO date ranges cleanly", () => {
      const res = planFromMessage("明天上午 10 點到下午 2 點開會", {
        viewDateKeys: ["2026-12-17"],
        busyFor: () => [[]],
        now: new Date(2026, 11, 17, 10, 0),
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.proposals[0]).toMatchObject({ date: "2026-12-18", start: 10, end: 14, title: "開會" });
      }
    });

    it("preserves 總複習 label on partial placement in parent study-plan mode", () => {
      const res = createStudyPlan(
        {
          subject: "OS",
          mode: "parent",
          examDateKey: "2026-12-06",
          topics: ["Ch1", "Ch2", "Ch3", "Ch4"],
          sessionHours: 2,
          maxHoursPerDay: 2,
        },
        {},
        new Date(2026, 11, 4, 9, 0),
      );
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.sessions.some((s) => s.title === "OS：總複習")).toBe(true);
      }
      expect(getEntertainmentBlockedMessage([])).toContain("讀書計畫");
    });

    it("respects invalid date errors and deadlines in findEventsToDelete", () => {
      const items = [
        { id: "1", title: "讀書", date: "2026-12-18", start: 10 },
        { id: "2", title: "讀書", date: "2026-12-25", start: 10 },
      ];
      expect(findEventsToDelete("刪除 2/30 的讀書", items, new Date(2026, 11, 17, 10, 0))).toEqual([]);
      expect(findEventsToDelete("刪除 12/20 之前的讀書", items, new Date(2026, 11, 17, 10, 0)).map((i) => i.id)).toEqual(["1"]);
    });

    it("handles half-hour duration & avoids false availability routing on multi-task scheduling", () => {
      expect(parseAvailabilityDuration("明天有半小時空檔嗎？")).toBe(0.5);
      expect(parseAvailabilityDuration("我明天十分有空嗎？")).toBe(1);
      expect(isAvailabilityQuestion("明天下午安排 2 小時複習微積分，還有預留 1 小時運動時間")).toBe(false);
    });

    it("returns consistent reply text when period-filtered availability finds no slots", async () => {
      const now = new Date(2026, 11, 17, 10, 0);
      const client = new McpClient(
        new InProcessMcpTransport(createRiriMcpServer(), () => ({
          now,
          busyByDate: { "2026-12-18": [{ start: 12, end: 24 }] },
        })),
      );
      const res = await runButlerWithMcp({
        text: "明天下午有空嗎？",
        mcpClient: client,
        now,
      });
      expect(res.availabilityResult?.slots).toEqual([]);
      expect(res.reply).toContain("找不到");
    });
  });

  describe("4. Gemini Schema, Persona, Invite & i18n Resilience", () => {
    it("sanitizes nested object, array, and union types for Gemini tool schemas", () => {
      const sanitized = sanitizeGeminiParameters({
        name: "complex_tool",
        description: "Test",
        inputSchema: {
          type: "object",
          properties: {
            tags: { type: "array" },
            query: { type: ["string", "null"] as unknown as "string", description: "q" },
          },
          required: ["query", "nonexistent"],
        },
      });
      expect((sanitized.properties as Record<string, Record<string, unknown>>).tags.items).toEqual({ type: "string" });
      expect((sanitized.properties as Record<string, Record<string, unknown>>).query.type).toBe("string");
      expect(sanitized.required).toEqual(["query"]);
    });

    it("normalizes Gemini conversation history to valid user/model alternation", () => {
      const contents = normalizeGeminiContents(
        [
          { role: "assistant", text: "Leading model turn should be dropped" },
          { role: "user", text: "Hello" },
          { role: "user", text: "Second consecutive user message" },
        ],
        "Current message",
      );
      expect(contents[0].role).toBe("user");
      expect(contents).toHaveLength(1);
      expect(contents[0].parts).toHaveLength(3);
    });

    it("guards normalizePersona & deleteSavedPersona against malformed inputs", () => {
      const safe = normalizePersona({ name: 123 as unknown as string, tone: "toString" as unknown as "warm" });
      expect(safe.name).toBe("管家");
      expect(safe.tone).toBe("warm");

      const afterDelete = deleteSavedPersona(
        { activeId: "only-custom", personas: [{ ...safe, id: "only-custom" }] },
        "only-custom",
      );
      expect(afterDelete.activeId).toBe("default-riri");
    });

    it("guards invite.ts in SSR (no window) and normalizes invite links", () => {
      expect(buildInviteLink("https://riri.app///", "abc 123")).toBe("https://riri.app/#invite=abc%20123");
      expect(() => rememberInviteFromUrl()).not.toThrow();
      expect(getPendingInvite()).toBeNull();
      expect(() => clearPendingInvite()).not.toThrow();
    });

    it("guards i18n against prototype keys and invalid Dates", () => {
      expect(translate("zh", "x.hours", {})).toBe("{n} 小時");
      expect(translate("zh", "x.hours", { n: 2 })).toBe("2 小時");
      expect(formatDateLabel(new Date("invalid"), "en")).toBe("");
      expect(formatWeekdayLabel(new Date("invalid"), "zh")).toBe("");
    });
  });
});
