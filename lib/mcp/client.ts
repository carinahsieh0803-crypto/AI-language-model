import type { McpServer } from "./server";
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  McpExecutionContext,
  McpExecutionRecord,
  McpToolCallResult,
  McpToolDefinition,
} from "./types";

export interface McpTransport {
  request(rpc: JsonRpcRequest): Promise<JsonRpcResponse>;
}

export class InProcessMcpTransport implements McpTransport {
  constructor(
    private readonly server: McpServer,
    private readonly getContext: () => McpExecutionContext = () => ({}),
  ) {}

  async request(rpc: JsonRpcRequest): Promise<JsonRpcResponse> {
    return this.server.handleJsonRpc(rpc, this.getContext());
  }
}

export class HttpMcpTransport implements McpTransport {
  constructor(
    private readonly endpoint = "/api/mcp",
    private readonly getContext?: () => McpExecutionContext,
    private readonly timeoutMs = 15_000,
  ) {}

  async request(rpc: JsonRpcRequest): Promise<JsonRpcResponse> {
    const context = this.getContext ? this.getContext() : undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(context ? { ...rpc, context } : rpc),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`MCP HTTP error: ${response.status}`);
      }
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("MCP HTTP response is not valid JSON");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("MCP HTTP response is not a valid JSON-RPC object");
      }
      return parsed as JsonRpcResponse;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class McpClient {
  private nextId = 1;
  private cachedTools: McpToolDefinition[] | null = null;
  private inFlightToolsPromise: Promise<McpToolDefinition[]> | null = null;

  constructor(private readonly transport: McpTransport) {}

  private async send<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    const response = await this.transport.request({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    if (!response || typeof response !== "object") {
      throw new Error("MCP error: empty or invalid response");
    }
    if (response.error) {
      throw new Error(`MCP error (${response.error.code}): ${response.error.message}`);
    }
    if (response.id !== undefined && response.id !== null && response.id !== id) {
      throw new Error("MCP error: mismatched JSON-RPC response id");
    }
    if (!("result" in response)) {
      throw new Error("MCP error: missing result field");
    }
    return response.result as T;
  }

  async initialize() {
    return this.send<{
      protocolVersion: string;
      capabilities: Record<string, unknown>;
      serverInfo: { name: string; version: string };
    }>("initialize");
  }

  async listTools(forceRefresh = false): Promise<McpToolDefinition[]> {
    if (!forceRefresh && this.cachedTools) {
      return [...this.cachedTools];
    }
    if (!forceRefresh && this.inFlightToolsPromise) {
      const tools = await this.inFlightToolsPromise;
      return [...tools];
    }
    const fetchPromise = this.send<{ tools?: McpToolDefinition[] }>("tools/list").then((res) => {
      const tools = Array.isArray(res?.tools) ? res.tools : [];
      this.cachedTools = tools;
      return tools;
    }).finally(() => {
      if (this.inFlightToolsPromise === fetchPromise) {
        this.inFlightToolsPromise = null;
      }
    });
    this.inFlightToolsPromise = fetchPromise;
    const tools = await fetchPromise;
    return [...tools];
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ result: McpToolCallResult; record: McpExecutionRecord }> {
    const startedAt = Date.now();
    const rawResult = await this.send<McpToolCallResult>("tools/call", {
      name,
      arguments: args,
    });
    const result: McpToolCallResult = rawResult && typeof rawResult === "object"
      ? {
          ...rawResult,
          content: Array.isArray(rawResult.content) ? rawResult.content : [],
        }
      : { content: [] };
    const durationMs = Math.max(0, Date.now() - startedAt);
    const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `mcp-${crypto.randomUUID()}`
      : `mcp-${startedAt}-${Math.random().toString(36).slice(2, 9)}`;
    const record: McpExecutionRecord = {
      id,
      toolName: name,
      arguments: args,
      result,
      isError: Boolean(result.isError),
      durationMs,
      timestamp: new Date(startedAt).toISOString(),
    };
    return { result, record };
  }
}
