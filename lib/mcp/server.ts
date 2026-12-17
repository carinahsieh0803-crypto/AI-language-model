import type {
  JsonRpcRequest,
  JsonRpcResponse,
  McpExecutionContext,
  McpToolCallResult,
  McpToolDefinition,
} from "./types";

export type McpToolHandler = (
  args: Record<string, unknown>,
  context: McpExecutionContext,
) => Promise<McpToolCallResult> | McpToolCallResult;

type RegisteredTool = {
  definition: McpToolDefinition;
  handler: McpToolHandler;
};

export class McpServer {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly serverInfo: { name: string; version: string };

  constructor(serverInfo = { name: "riri-schedule-mcp", version: "1.0.0" }) {
    this.serverInfo = serverInfo;
  }

  registerTool(definition: McpToolDefinition, handler: McpToolHandler): this {
    this.tools.set(definition.name, { definition, handler });
    return this;
  }

  listTools(): { tools: McpToolDefinition[] } {
    return {
      tools: Array.from(this.tools.values(), (entry) => entry.definition),
    };
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
    context: McpExecutionContext = {},
  ): Promise<McpToolCallResult> {
    const entry = this.tools.get(name);
    if (!entry) {
      return {
        isError: true,
        content: [{ type: "text", text: `找不到 MCP 工具：${name}` }],
      };
    }

    const safeArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const missing = (entry.definition.inputSchema.required ?? []).filter(
      (field) =>
        !Object.hasOwn(safeArgs, field)
        || safeArgs[field] === undefined
        || safeArgs[field] === null
        || safeArgs[field] === "",
    );
    if (missing.length > 0) {
      return {
        isError: true,
        content: [{ type: "text", text: `缺少必要參數：${missing.join("、")}` }],
      };
    }

    try {
      return await entry.handler(safeArgs, context ?? {});
    } catch {
      return {
        isError: true,
        content: [{ type: "text", text: `執行 MCP 工具 ${name} 失敗` }],
      };
    }
  }

  async handleJsonRpc(
    request: JsonRpcRequest,
    context: McpExecutionContext = {},
  ): Promise<JsonRpcResponse> {
    if (!request || typeof request !== "object" || Array.isArray(request)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const reqId = typeof request.id === "string" || typeof request.id === "number"
      ? request.id
      : null;

    if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    if (request.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: this.serverInfo,
        },
      };
    }

    if (request.method === "notifications/initialized" || request.method === "ping") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {},
      };
    }

    if (request.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: this.listTools(),
      };
    }

    if (request.method === "tools/call") {
      const params = request.params && typeof request.params === "object" && !Array.isArray(request.params)
        ? request.params
        : null;
      const name = params && typeof params.name === "string" ? params.name : "";
      if (!name) {
        return {
          jsonrpc: "2.0",
          id: reqId,
          error: { code: -32602, message: "Missing required parameter: name" },
        };
      }
      if (
        params?.arguments !== undefined
        && (typeof params.arguments !== "object" || params.arguments === null || Array.isArray(params.arguments))
      ) {
        return {
          jsonrpc: "2.0",
          id: reqId,
          error: { code: -32602, message: "Invalid parameter: arguments must be an object" },
        };
      }
      const args = (params?.arguments as Record<string, unknown> | undefined) ?? {};
      const toolResult = await this.callTool(name, args, context);
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: toolResult,
      };
    }

    return {
      jsonrpc: "2.0",
      id: reqId,
      error: { code: -32601, message: `Method not found: ${request.method}` },
    };
  }
}
