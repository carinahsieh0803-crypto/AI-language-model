import { describe, expect, it } from "vitest";
import { parseStudyPlanInstruction, runButlerWithMcp } from "../../lib/ai-butler-agent";
import { formatReplyWithPersona, normalizePersona, type AiPersona } from "../../lib/ai-persona";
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
});
