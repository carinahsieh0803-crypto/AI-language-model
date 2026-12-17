import { NextResponse } from "next/server";
import { executeExternalMcpAction } from "@/lib/mcp/external";
import { assertServerEgressSafe } from "@/lib/mcp/ssrf-server";
import type { ExternalMcpServerConfig } from "@/lib/mcp/types";
import { getAuthenticatedUserId } from "@/lib/supabase/server";

type ProxyRequestBody = {
  action?: "test" | "listTools" | "callTool";
  server?: ExternalMcpServerConfig;
  toolName?: string;
  arguments?: Record<string, unknown>;
};

export async function POST(request: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    return NextResponse.json(
      { ok: false, error: "請先登入後再連線外部 MCP Server" },
      { status: 401 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "請求 JSON 格式不正確" },
      { status: 400 },
    );
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json(
      { ok: false, error: "請求內容必須為 JSON 物件" },
      { status: 400 },
    );
  }

  const body = rawBody as ProxyRequestBody;
  if (body.action !== "test" && body.action !== "listTools" && body.action !== "callTool") {
    return NextResponse.json(
      { ok: false, error: "不支援的 action 參數" },
      { status: 400 },
    );
  }

  if (
    !body.server
    || typeof body.server !== "object"
    || Array.isArray(body.server)
    || typeof body.server.url !== "string"
  ) {
    return NextResponse.json(
      { ok: false, error: "缺少有效的 server 設定或 URL" },
      { status: 400 },
    );
  }

  if (body.arguments !== undefined && (typeof body.arguments !== "object" || body.arguments === null || Array.isArray(body.arguments))) {
    return NextResponse.json(
      { ok: false, error: "arguments 必須為 JSON 物件" },
      { status: 400 },
    );
  }

  const requestOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return undefined;
    }
  })();

  try {
    await assertServerEgressSafe(body.server.url, requestOrigin);

    const output = await executeExternalMcpAction({
      action: body.action,
      server: body.server,
      toolName: typeof body.toolName === "string" ? body.toolName : undefined,
      arguments: body.arguments,
      allowedLocalDemoOrigin: requestOrigin,
    });

    return NextResponse.json({ ok: true, ...output });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return NextResponse.json({ ok: false, error: "外部 MCP Server 回應逾時" }, { status: 504 });
    }
    const message = error instanceof Error ? error.message : "外部 MCP 連線失敗";
    const isPolicyOrValidation =
      message.includes("安全政策")
      || message.includes("URL")
      || message.includes("缺少")
      || message.includes("不支援");
    return NextResponse.json(
      { ok: false, error: message },
      { status: isPolicyOrValidation ? 400 : 502 },
    );
  }
}
