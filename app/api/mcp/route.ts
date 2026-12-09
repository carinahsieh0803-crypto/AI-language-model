import { NextResponse } from "next/server";
import { createRiriMcpServer } from "@/lib/mcp/tools";
import type { JsonRpcRequest, McpExecutionContext } from "@/lib/mcp/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as JsonRpcRequest & { context?: McpExecutionContext };
    const { context, ...rpc } = body;
    const server = createRiriMcpServer();
    const response = await server.handleJsonRpc(rpc, context ?? {});
    return NextResponse.json(response);
  } catch (error) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: error instanceof Error ? error.message : "Parse error",
        },
      },
      { status: 400 },
    );
  }
}
