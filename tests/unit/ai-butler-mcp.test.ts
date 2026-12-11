import { describe, expect, it } from "vitest";
import { parseStudyPlanInstruction, runButlerWithMcp } from "../../lib/ai-butler-agent";
import {
  createDefaultPersonaStore,
  deleteSavedPersona,
  formatReplyWithPersona,
  normalizePersona,
  upsertSavedPersona,
  type AiPersona,
} from "../../lib/ai-persona";
import { InProcessMcpTransport, McpClient } from "../../lib/mcp/client";
import { createRiriMcpServer } from "../../lib/mcp/tools";
import type { StudySession } from "../../lib/study-plan";

describe("AI Butler + MCP + Exam Countdown + Persona", () => {
  const now = new Date(2026, 11, 9, 10, 0); // 2026-12-09 10:00

  it("parses '我 12/18 要考作業系統，總共有 8 章，幫我安排讀書計畫。' and runs create_study_plan via MCP", async () => {
    const parsed = parseStudyPlanInstruction("我 12/18 要考作業系統，總共有 8 章，幫我安排讀書計畫。", "chill", now);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.subject).toBe("作業系統");
      expect(parsed.data.examDateKey).toBe("2026-12-18");
      expect(parsed.data.chapterCount).toBe(8);
    }

    const server = createRiriMcpServer();
    const client = new McpClient(new InProcessMcpTransport(server, () => ({ now })));
    const persona: AiPersona = {
      name: "小日",
      tone: "energetic",
      catchphrase: "今天也要加油喔！",
      strictness: 4,
    };

    const res = await runButlerWithMcp({
      text: "我 12/18 要考作業系統，總共有 8 章，幫我安排讀書計畫。",
      mcpClient: client,
      persona,
      planMode: "chill",
      now,
    });

    expect(res.discoveredTools.some((t) => t.name === "create_study_plan")).toBe(true);
    expect(res.toolRecords).toHaveLength(1);
    expect(res.toolRecords[0].toolName).toBe("create_study_plan");
    expect(res.toolRecords[0].isError).toBe(false);
    expect(res.proposals).toHaveLength(9);
    expect(res.proposals?.every((p) => p.locked === true)).toBe(true);
    expect(res.reply).toContain("收到！");
    expect(res.reply).toContain("今天也要加油喔！");
  });

  it("blocks entertainment in parent mode when unfinished study sessions exist", async () => {
    const lockedSession: StudySession = {
      id: "study-1",
      title: "作業系統：第 1 章",
      category: "學習",
      dateKey: "2026-12-15",
      start: 19,
      end: 21,
      locked: true,
    };
    const server = createRiriMcpServer();
    const client = new McpClient(
      new InProcessMcpTransport(server, () => ({
        now,
        studySessions: [lockedSession],
        completedStudyIds: [],
      })),
    );

    const res = await runButlerWithMcp({
      text: "明天晚上排 1 小時打電動",
      mcpClient: client,
      planMode: "parent",
      now,
    });

    expect(res.toolRecords[0].toolName).toBe("schedule_tasks");
    expect(res.toolRecords[0].isError).toBe(true);
    expect(res.proposals).toBeUndefined();
    expect(res.reply).toContain("作業系統：第 1 章");
  });

  it("parses '18:00之後' as a 18:00-24:00 window and cleans filler words from title", async () => {
    const server = createRiriMcpServer();
    // 2026-12-09 (週三) -> 下週為 2026-12-14 ~ 2026-12-20
    // 假設 2026-12-14 18:00-19:00 已有行程，應該自動避開排到 19:00-20:00
    const client = new McpClient(
      new InProcessMcpTransport(server, () => ({
        now,
        busyByDate: {
          "2026-12-14": [{ start: 18, end: 19 }],
        },
      })),
    );

    const res = await runButlerWithMcp({
      text: "下周每天練舞一小時 幫我排18:00之後",
      mcpClient: client,
      planMode: "parent",
      now,
    });

    expect(res.toolRecords[0].toolName).toBe("schedule_tasks");
    expect(res.toolRecords[0].isError).toBe(false);
    expect(res.proposals).toHaveLength(7);
    expect(res.proposals?.every((p) => p.title === "練舞")).toBe(true);
    expect(res.proposals?.every((p) => p.start >= 18 && p.end <= 24)).toBe(true);
    const monday = res.proposals?.find((p) => p.date === "2026-12-14");
    expect(monday).toMatchObject({ start: 19, end: 20 });
  });

  it("supports '刪除所有' and listing events via MCP list_events", async () => {
    const server = createRiriMcpServer();
    const client = new McpClient(
      new InProcessMcpTransport(server, () => ({
        now,
        events: [
          { id: "e1", title: "作業系統：第 1 章", category: "學習", date: "2026-12-16", start: 10, end: 12 },
          { id: "e2", title: "專案週會", category: "工作", date: "2026-12-17", start: 14, end: 15 },
        ],
      })),
    );

    const delAll = await runButlerWithMcp({
      text: "刪除所有",
      mcpClient: client,
      now,
    });
    expect(delAll.toolRecords[0].toolName).toBe("find_events_to_delete");
    expect(delAll.deleteCandidates).toHaveLength(2);

    const listRes = await runButlerWithMcp({
      text: "我下週有什麼行程？",
      mcpClient: client,
      now,
    });
    expect(listRes.toolRecords[0].toolName).toBe("list_events");
    expect(listRes.reply).toContain("作業系統：第 1 章");
  });

  it("verifies all advertised AI Butler + MCP features work end-to-end", async () => {
    const fridayNow = new Date(2026, 11, 11, 15, 0); // 2026-12-11 (週五)
    const server = createRiriMcpServer();
    const studySessions: StudySession[] = [
      { id: "s1", title: "作業系統：第 1 章", category: "學習", dateKey: "2026-12-16", start: 10, end: 12, locked: true },
    ];
    const client = new McpClient(
      new InProcessMcpTransport(server, () => ({
        now: fridayNow,
        viewDateKeys: [
          "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10",
          "2026-12-11", "2026-12-12", "2026-12-13",
        ],
        events: [
          { id: "s1", title: "作業系統：第 1 章", category: "學習", date: "2026-12-16", start: 10, end: 12 },
          { id: "e1", title: "團隊週會", category: "工作", date: "2026-12-11", start: 16, end: 17 },
        ],
        studySessions,
        completedStudyIds: [],
      })),
    );

    // 1. 取消下週三的讀書。（下週三是 2026-12-16，應透過學習類別同義詞找到「作業系統：第 1 章」）
    const cancelWedStudy = await runButlerWithMcp({
      text: "取消下週三的讀書。",
      mcpClient: client,
      now: fridayNow,
    });
    expect(cancelWedStudy.toolRecords[0].toolName).toBe("find_events_to_delete");
    expect(cancelWedStudy.deleteCandidates).toHaveLength(1);
    expect(cancelWedStudy.deleteCandidates?.[0].id).toBe("s1");

    // 2. 優先安排策略範圍列舉讀書計畫
    const calcPlan = await runButlerWithMcp({
      text: "12/20 考微積分，範圍有極限、微分、積分，用嚴格模式排讀書計畫",
      mcpClient: client,
      now: fridayNow,
    });
    expect(calcPlan.toolRecords[0].toolName).toBe("create_study_plan");
    expect(calcPlan.proposals).toHaveLength(4); // 3 topics + 總複習

    // 3. 一般多任務排程
    const multiTask = await runButlerWithMcp({
      text: "幫我下週三下午排 2 小時複習微積分，晚上排 1 小時打電動",
      mcpClient: client,
      now: fridayNow,
    });
    expect(multiTask.toolRecords[0].toolName).toBe("schedule_tasks");
    expect(multiTask.proposals).toHaveLength(2);

    // 4. 指定時間區間排程
    const reportTask = await runButlerWithMcp({
      text: "明天 3 點到 5 點寫報告",
      mcpClient: client,
      now: fridayNow,
    });
    expect(reportTask.proposals?.[0]).toMatchObject({ date: "2026-12-12", start: 15, end: 17 });

    // 5. 查詢空檔、今日行程、讀書進度、日期
    const avail = await runButlerWithMcp({
      text: "這週什麼時候有 2 小時空檔？",
      mcpClient: client,
      now: fridayNow,
      viewDateKeys: [
        "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10",
        "2026-12-11", "2026-12-12", "2026-12-13",
      ],
    });
    expect(avail.toolRecords[0].toolName).toBe("find_available_slots");
    expect(avail.availabilityResult?.slots.length).toBeGreaterThan(0);

    const todayEvents = await runButlerWithMcp({ text: "今天要幹嘛？", mcpClient: client, now: fridayNow });
    expect(todayEvents.toolRecords[0].toolName).toBe("list_events");
    expect(todayEvents.reply).toContain("團隊週會");

    const progress = await runButlerWithMcp({ text: "我的讀書進度如何？", mcpClient: client, now: fridayNow });
    expect(progress.toolRecords[0].toolName).toBe("analyze_study_progress");
    expect(progress.reply).toContain("0 / 2 小時");

    const todayDate = await runButlerWithMcp({ text: "今天幾月幾號？", mcpClient: client, now: fridayNow });
    expect(todayDate.toolRecords[0].toolName).toBe("get_current_date");
    expect(todayDate.reply).toContain("12");

    // 6. 特定星期查詢空檔與行程（以 2026-12-11 週五為基準，下週三為 2026-12-16）
    const nextWedAvail = await runButlerWithMcp({ text: "下週三有空嗎？", mcpClient: client, now: fridayNow });
    expect(nextWedAvail.toolRecords[0].toolName).toBe("find_available_slots");
    expect(nextWedAvail.availabilityResult?.dateKeys).toEqual(["2026-12-16"]);
    expect(nextWedAvail.availabilityResult?.slots.length).toBeGreaterThan(0);

    const nextWedTodo = await runButlerWithMcp({ text: "下週三要幹嘛？", mcpClient: client, now: fridayNow });
    expect(nextWedTodo.toolRecords[0].toolName).toBe("list_events");
    expect(nextWedTodo.reply).toContain("作業系統：第 1 章");
  });

  it("normalizes and formats replies according to custom AI persona", () => {
    const persona = normalizePersona({
      name: "嚴師管家",
      tone: "strict",
      catchphrase: "不准偷懶。",
      strictness: 5,
    });
    const formatted = formatReplyWithPersona("已為你安排 3 筆行程。", persona);
    expect(formatted).toContain("[嚴師管家 督導]");
    expect(formatted).toContain("請務必按時完成，不要拖延。");
    expect(formatted).toContain("不准偷懶。");
  });

  it("retains saved personas, switches active persona, and deletes custom personas safely", () => {
    const initial = createDefaultPersonaStore();
    expect(initial.personas).toHaveLength(1);
    expect(initial.activeId).toBe("default-riri");

    const added = upsertSavedPersona(initial, {
      name: "學霸夥伴",
      tone: "energetic",
      catchphrase: "衝刺吧！",
      strictness: 4,
    });
    expect(added.store.personas).toHaveLength(2);
    expect(added.store.activeId).toBe(added.saved.id);

    const afterDelete = deleteSavedPersona(added.store, added.saved.id);
    expect(afterDelete.personas).toHaveLength(1);
    expect(afterDelete.activeId).toBe("default-riri");

    // 預設人設不可刪除
    const keepDefault = deleteSavedPersona(afterDelete, "default-riri");
    expect(keepDefault.personas).toHaveLength(1);
  });
});
