import { NextResponse } from "next/server";
import { createRiriMcpServer } from "@/lib/mcp/tools";
import type { JsonRpcRequest, McpExecutionContext } from "@/lib/mcp/types";
import { getAuthenticatedUserId } from "@/lib/supabase/server";

export async function GET() {
  const server = createRiriMcpServer();
  const { tools } = server.listTools();
  return NextResponse.json({
    ok: true,
    protocolVersion: "2024-11-05",
    serverInfo: { name: "riri-schedule-mcp", version: "1.0.0" },
    toolsCount: tools.length,
    tools: tools.map((t) => ({ name: t.name, description: t.description })),
  });
}

function sanitizeMcpContext(raw: unknown): McpExecutionContext {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  let now: Date | undefined;
  if (typeof rec.now === "string" || typeof rec.now === "number") {
    const parsed = new Date(rec.now);
    if (Number.isFinite(parsed.getTime())) now = parsed;
  }
  return {
    ...(now ? { now } : {}),
    ...(Array.isArray(rec.viewDateKeys)
      ? { viewDateKeys: rec.viewDateKeys.filter((k): k is string => typeof k === "string").slice(0, 60) }
      : {}),
    ...(Array.isArray(rec.categoryNames)
      ? { categoryNames: rec.categoryNames.filter((k): k is string => typeof k === "string").slice(0, 50) }
      : {}),
    ...(typeof rec.defaultTitle === "string" ? { defaultTitle: rec.defaultTitle.slice(0, 120) } : {}),
    ...(rec.busyByDate && typeof rec.busyByDate === "object" && !Array.isArray(rec.busyByDate)
      ? { busyByDate: rec.busyByDate as McpExecutionContext["busyByDate"] }
      : {}),
    ...(Array.isArray(rec.events)
      ? { events: (rec.events as McpExecutionContext["events"])?.slice(0, 500) }
      : {}),
    ...(Array.isArray(rec.studySessions)
      ? { studySessions: (rec.studySessions as McpExecutionContext["studySessions"])?.slice(0, 200) }
      : {}),
    ...(Array.isArray(rec.completedStudyIds)
      ? { completedStudyIds: rec.completedStudyIds.filter((id): id is string => typeof id === "string").slice(0, 200) }
      : {}),
  };
}

export async function POST(request: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Unauthorized" },
      },
      { status: 401 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      },
      { status: 400 },
    );
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      },
      { status: 400 },
    );
  }

  const { context, ...rpc } = rawBody as JsonRpcRequest & { context?: unknown };
  const server = createRiriMcpServer();
  const response = await server.handleJsonRpc(rpc as JsonRpcRequest, sanitizeMcpContext(context));
  return NextResponse.json(response);
}
