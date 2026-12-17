import type {
  ExternalMcpServerConfig,
  JsonRpcRequest,
  JsonRpcResponse,
  McpExecutionRecord,
  McpToolCallResult,
  McpToolDefinition,
} from "./types";

const LOCAL_STORAGE_KEY = "riri-external-mcp-servers-v1";
const REQUEST_TIMEOUT_MS = 15_000;
const PROXY_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap to prevent OOM DoS
const FORBIDDEN_HEADER_NAMES = new Set([
  "host",
  "cookie",
  "set-cookie",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "content-type",
  "accept",
  "mcp-session-id",
  "metadata-flavor",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
]);

function parseIpv4Parts(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice(7);
    if (tail.includes(".")) {
      return isPrivateOrReservedIp(tail);
    }
    const hexParts = tail.split(":");
    if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      return isPrivateOrReservedIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }
    return true;
  }

  // IPv4 checks
  const ipv4 = parseIpv4Parts(ip);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 192 && b === 0) return true; // 192.0.0.0/16 reserved
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // IPv6 checks
  if (ip.includes(":")) {
    if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") return true;
    const firstSegment = ip.split(":")[0] || "0";
    if (/^fe[89ab][0-9a-f]?$/.test(firstSegment)) return true; // fe80::/10 link-local
    if (/^f[cd][0-9a-f]{2}$/.test(firstSegment)) return true; // fc00::/7 ULA
    if (/^ff[0-9a-f]{2}$/.test(firstSegment)) return true; // ff00::/8 multicast
    if (firstSegment === "100" && ip.startsWith("100::")) return true;
    return false;
  }

  return false;
}

export function validateExternalMcpUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  if (typeof rawUrl !== "string") {
    return { ok: false, error: "請輸入 MCP Server 的 URL" };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, error: "請輸入有效的 MCP Server URL" };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "僅支援 http:// 或 https:// 協定的 MCP Server" };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: "URL 不可內嵌帳號密碼，請改用自訂標頭傳遞驗證資訊" };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: "MCP Server URL 格式不正確" };
  }
}

export function validateServerEgressUrl(
  rawUrl: string,
  allowedLocalDemoOrigin?: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  const baseCheck = validateExternalMcpUrl(rawUrl);
  if (!baseCheck.ok) return baseCheck;
  const parsed = baseCheck.url;

  if (
    allowedLocalDemoOrigin
    && parsed.origin === allowedLocalDemoOrigin
    && parsed.pathname === "/api/mcp/demo"
  ) {
    return { ok: true, url: parsed };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host.endsWith(".internal")
    || host === "metadata.google.internal"
    || host === "metadata"
    || /^\d+$/.test(host) // decimal IP shorthand e.g. 2130706433
    || /^0x[0-9a-f]+$/i.test(host) // hex IP shorthand
    || isPrivateOrReservedIp(host)
  ) {
    return { ok: false, error: "安全政策禁止連線至本機、內部網路或雲端中繼資料位址" };
  }

  return { ok: true, url: parsed };
}

export function sanitizeCustomHeaders(customHeaders?: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  if (!customHeaders || typeof customHeaders !== "object" || Array.isArray(customHeaders)) {
    return safe;
  }
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(customHeaders)) {
    if (count >= 20) break;
    if (typeof rawKey !== "string" || typeof rawVal !== "string") continue;
    const key = rawKey.trim();
    const lower = key.toLowerCase();
    if (!key || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(key)) continue;
    if (lower === "__proto__" || lower === "constructor" || lower === "prototype") continue;
    if (FORBIDDEN_HEADER_NAMES.has(lower)) continue;
    if (/[\r\n\0]/.test(rawVal) || rawVal.length > 4096) continue;
    // Reject non-ISO-8859-1 characters that crash Node/Fetch Headers
    if (/[^\x20-\x7e\t]/.test(rawVal)) continue;
    safe[key] = rawVal.trim();
    count += 1;
  }
  return safe;
}

export function parseSseEvents(rawText: string): Array<{ event: string; data: string }> {
  const events: Array<{ event: string; data: string }> = [];
  const blocks = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n\n");
  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join("\n") });
    }
  }
  return events;
}

function buildRpcHeaders(customHeaders?: Record<string, string>, sessionId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    ...sanitizeCustomHeaders(customHeaders),
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }
  return headers;
}

async function readBoundedText(res: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (text.length > maxBytes) {
      throw new Error("外部 MCP 回應大小超過限制");
    }
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let result = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error("外部 MCP 回應大小超過安全限制（2MB）");
      }
      result += decoder.decode(value, { stream: true });
    }
    result += decoder.decode();
    return result;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function normalizeToolsList(raw: unknown): McpToolDefinition[] {
  if (!Array.isArray(raw)) return [];
  const normalized: McpToolDefinition[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== "string" || !rec.name.trim()) continue;
    const rawSchema = rec.inputSchema && typeof rec.inputSchema === "object"
      ? (rec.inputSchema as Record<string, unknown>)
      : {};
    const props = rawSchema.properties && typeof rawSchema.properties === "object" && !Array.isArray(rawSchema.properties)
      ? (rawSchema.properties as McpToolDefinition["inputSchema"]["properties"])
      : {};
    const required = Array.isArray(rawSchema.required)
      ? rawSchema.required.filter((r): r is string => typeof r === "string")
      : undefined;
    normalized.push({
      name: rec.name.trim().slice(0, 100),
      description: typeof rec.description === "string" ? rec.description.slice(0, 600) : "",
      inputSchema: {
        type: "object",
        properties: props,
        ...(required && required.length > 0 ? { required } : {}),
      },
    });
  }
  return normalized;
}

function normalizeToolCallResult(raw: unknown): McpToolCallResult {
  if (!raw || typeof raw !== "object") {
    return { content: [] };
  }
  const rec = raw as Record<string, unknown>;
  const content: Array<{ type: "text"; text: string }> = [];
  if (Array.isArray(rec.content)) {
    for (const block of rec.content.slice(0, 50)) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (typeof b.text === "string") {
        content.push({ type: "text", text: b.text.slice(0, 16_000) });
      } else if (typeof b.type === "string") {
        content.push({ type: "text", text: `[${b.type}]` });
      }
    }
  }
  return {
    content,
    ...(rec.structuredContent && typeof rec.structuredContent === "object" && !Array.isArray(rec.structuredContent)
      ? { structuredContent: rec.structuredContent as Record<string, unknown> }
      : {}),
    ...(rec.isError ? { isError: true } : {}),
  };
}

async function sendStreamableHttpRpc(
  server: ExternalMcpServerConfig,
  rpc: JsonRpcRequest | { jsonrpc: "2.0"; method: string; params?: Record<string, unknown> },
  sessionId?: string,
): Promise<{ response: JsonRpcResponse | null; sessionId?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const isNotification = !("id" in rpc);
  try {
    const res = await fetch(server.url, {
      method: "POST",
      headers: buildRpcHeaders(server.headers, sessionId),
      body: JSON.stringify(rpc),
      redirect: "error",
      signal: controller.signal,
    });

    const nextSessionId = res.headers.get("mcp-session-id") ?? res.headers.get("Mcp-Session-Id") ?? sessionId;
    if (!res.ok) {
      const errText = await readBoundedText(res, 4096).catch(() => "");
      throw new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ""}`);
    }

    if (isNotification || res.status === 202 || res.status === 204) {
      await res.body?.cancel().catch(() => {});
      return { response: null, sessionId: nextSessionId };
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream") && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let totalBytes = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            buffer += decoder.decode();
          } else {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_RESPONSE_BYTES) {
              throw new Error("外部 MCP SSE 回應超過大小限制");
            }
            buffer += decoder.decode(value, { stream: true });
          }

          const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
          const boundary = done ? normalized.length : normalized.lastIndexOf("\n\n");
          if (boundary !== -1) {
            const chunk = normalized.slice(0, boundary);
            buffer = done ? "" : normalized.slice(boundary + 2);
            for (const evt of parseSseEvents(chunk)) {
              try {
                const parsed = JSON.parse(evt.data) as JsonRpcResponse;
                if (parsed && typeof parsed === "object" && parsed.id === rpc.id) {
                  return { response: parsed, sessionId: nextSessionId };
                }
              } catch {
                // Ignore non-JSON SSE keepalive/comment payloads
              }
            }
          }
          if (done) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      throw new Error("SSE 回應中找不到符合請求 ID 的 JSON-RPC 結果");
    }

    const rawText = await readBoundedText(res);
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error("外部 MCP Server 回傳了非 JSON 格式的內容");
    }
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      throw new Error("外部 MCP Server 回傳了無效的 JSON-RPC 物件");
    }
    return { response: json as JsonRpcResponse, sessionId: nextSessionId };
  } finally {
    clearTimeout(timer);
  }
}

async function sendLegacySseRpc(
  server: ExternalMcpServerConfig,
  requests: JsonRpcRequest[],
  allowedLocalDemoOrigin?: string,
): Promise<JsonRpcResponse[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const safeHeaders = sanitizeCustomHeaders(server.headers);
  const expectedIds = new Set(requests.map((r) => r.id).filter((id): id is string | number => id !== null));
  const serverOrigin = new URL(server.url).origin;

  try {
    const sseRes = await fetch(server.url, {
      method: "GET",
      headers: {
        ...safeHeaders,
        Accept: "text/event-stream",
      },
      redirect: "error",
      signal: controller.signal,
    });

    if (!sseRes.ok || !sseRes.body) {
      throw new Error(`無法建立 SSE 連線（HTTP ${sseRes.status}）`);
    }

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let totalBytes = 0;
    let postUrl: string | null = null;
    const responses = new Map<string | number, JsonRpcResponse>();
    let nextRequestIndex = 0;

    const postNextRequest = async () => {
      if (!postUrl || nextRequestIndex >= requests.length) return;
      const req = requests[nextRequestIndex++];
      const postRes = await fetch(postUrl, {
        method: "POST",
        headers: {
          ...safeHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(req),
        redirect: "error",
        signal: controller.signal,
      });
      await postRes.body?.cancel().catch(() => {});
      if (!postRes.ok) {
        throw new Error(`SSE POST 失敗（HTTP ${postRes.status}）`);
      }
    };

    try {
      while (responses.size < expectedIds.size) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
        } else {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            throw new Error("外部 MCP SSE 串流超過大小限制");
          }
          buffer += decoder.decode(value, { stream: true });
        }

        const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        const lastBoundary = done ? normalized.length : normalized.lastIndexOf("\n\n");
        if (lastBoundary !== -1) {
          const completeChunk = normalized.slice(0, lastBoundary);
          buffer = done ? "" : normalized.slice(lastBoundary + 2);

          for (const evt of parseSseEvents(completeChunk)) {
            if (evt.event === "endpoint" && !postUrl) {
              let resolvedEndpoint: URL;
              try {
                resolvedEndpoint = new URL(evt.data.trim(), server.url);
              } catch {
                throw new Error("SSE 伺服器回傳了無效的 endpoint 位址");
              }
              if (resolvedEndpoint.origin !== serverOrigin) {
                throw new Error("安全政策禁止 SSE endpoint 導向不同來源主機");
              }
              const endpointCheck = validateServerEgressUrl(resolvedEndpoint.toString(), allowedLocalDemoOrigin);
              if (!endpointCheck.ok) {
                throw new Error(endpointCheck.error);
              }
              postUrl = resolvedEndpoint.toString();
            } else if (evt.event === "message") {
              try {
                const parsed = JSON.parse(evt.data) as JsonRpcResponse;
                if (
                  parsed
                  && typeof parsed === "object"
                  && parsed.id !== null
                  && parsed.id !== undefined
                  && expectedIds.has(parsed.id)
                ) {
                  responses.set(parsed.id, parsed);
                }
              } catch {
                // Ignore malformed SSE message
              }
            }
          }

          // Sequence initialize before subsequent requests to avoid unsafe pipelining
          if (postUrl && nextRequestIndex === 0) {
            await postNextRequest();
          } else if (postUrl && nextRequestIndex === 1 && requests[0]?.id !== null && responses.has(requests[0].id)) {
            const initResponse = responses.get(requests[0].id);
            if (initResponse?.error) break;
            // Send notifications/initialized best-effort before follow-up request
            await fetch(postUrl, {
              method: "POST",
              headers: {
                ...safeHeaders,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
              redirect: "error",
              signal: controller.signal,
            }).then((r) => r.body?.cancel().catch(() => {})).catch(() => {});
            await postNextRequest();
          }
        }
        if (done) break;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }

    if (!postUrl) {
      throw new Error("SSE 伺服器未回傳 endpoint 事件");
    }

    return requests.map((req) => {
      const matched = req.id !== null ? responses.get(req.id) : undefined;
      if (!matched) {
        throw new Error(`SSE 回應逾時：未收到請求 ${String(req.id)} 的結果`);
      }
      return matched;
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function executeExternalMcpAction(params: {
  action: "test" | "listTools" | "callTool";
  server: ExternalMcpServerConfig;
  toolName?: string;
  arguments?: Record<string, unknown>;
  allowedLocalDemoOrigin?: string;
}): Promise<{
  serverInfo?: { name: string; version: string };
  tools?: McpToolDefinition[];
  result?: McpToolCallResult;
  durationMs: number;
}> {
  const { action, server, toolName, arguments: toolArgs, allowedLocalDemoOrigin } = params;
  if (action !== "test" && action !== "listTools" && action !== "callTool") {
    throw new Error("不支援的 MCP 操作類型");
  }
  const check = validateServerEgressUrl(server?.url, allowedLocalDemoOrigin);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const startedAt = Date.now();

  if (server.transport === "sse") {
    const rpcList: JsonRpcRequest[] = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "riri-schedule", version: "1.0.0" },
        },
      },
    ];

    if (action === "test" || action === "listTools") {
      rpcList.push({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    } else if (action === "callTool") {
      if (!toolName) throw new Error("缺少 toolName");
      rpcList.push({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: toolName, arguments: toolArgs ?? {} },
      });
    }

    const resList = await sendLegacySseRpc(server, rpcList, allowedLocalDemoOrigin);
    const initRes = resList[0];
    if (initRes.error) throw new Error(initRes.error.message);
    const secondRes = resList[1];
    if (secondRes?.error) throw new Error(secondRes.error.message);

    const initResult = (initRes.result ?? {}) as { serverInfo?: { name: string; version: string } };
    if (action === "callTool") {
      return {
        serverInfo: initResult.serverInfo,
        result: normalizeToolCallResult(secondRes?.result),
        durationMs: Math.max(0, Date.now() - startedAt),
      };
    }

    const toolsResult = (secondRes?.result ?? { tools: [] }) as { tools?: unknown };
    return {
      serverInfo: initResult.serverInfo,
      tools: normalizeToolsList(toolsResult.tools),
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }

  // Streamable HTTP transport
  const init = await sendStreamableHttpRpc(
    server,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "riri-schedule", version: "1.0.0" },
      },
    },
    undefined,
  );
  if (!init.response) {
    throw new Error("MCP Server 未回應 initialize 請求");
  }
  if (init.response.error) {
    throw new Error(init.response.error.message);
  }
  const sessionId = init.sessionId;
  const serverInfo = ((init.response.result ?? {}) as { serverInfo?: { name: string; version: string } }).serverInfo;

  // Best-effort MCP notifications/initialized handshake
  await sendStreamableHttpRpc(
    server,
    { jsonrpc: "2.0", method: "notifications/initialized" },
    sessionId,
  ).catch(() => {});

  if (action === "callTool") {
    if (!toolName) throw new Error("缺少 toolName");
    const callRes = await sendStreamableHttpRpc(
      server,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: toolName, arguments: toolArgs ?? {} },
      },
      sessionId,
    );
    if (!callRes.response) {
      throw new Error("MCP Server 未回應 tools/call 請求");
    }
    if (callRes.response.error) {
      throw new Error(callRes.response.error.message);
    }
    return {
      serverInfo,
      result: normalizeToolCallResult(callRes.response.result),
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const listRes = await sendStreamableHttpRpc(
    server,
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    sessionId,
  );
  if (!listRes.response) {
    throw new Error("MCP Server 未回應 tools/list 請求");
  }
  if (listRes.response.error) {
    throw new Error(listRes.response.error.message);
  }
  const tools = normalizeToolsList(((listRes.response.result ?? {}) as { tools?: unknown }).tools);
  return {
    serverInfo,
    tools,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

export async function callExternalMcpViaProxy(params: {
  action: "test" | "listTools" | "callTool";
  server: ExternalMcpServerConfig;
  toolName?: string;
  arguments?: Record<string, unknown>;
}): Promise<{
  serverInfo?: { name: string; version: string };
  tools?: McpToolDefinition[];
  result?: McpToolCallResult;
  durationMs: number;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  try {
    const res = await fetch("/api/mcp/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const text = await res.text().catch(() => "");
    let payload: {
      ok?: boolean;
      error?: string;
      serverInfo?: { name: string; version: string };
      tools?: McpToolDefinition[];
      result?: McpToolCallResult;
      durationMs?: number;
    } | null = null;
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload = parsed;
        }
      } catch {
        // Non-JSON error page (e.g. reverse proxy 502/504 HTML)
      }
    }
    if (!res.ok || !payload?.ok) {
      throw new Error(payload?.error ?? `MCP Proxy 請求失敗（HTTP ${res.status}）`);
    }
    return {
      serverInfo: payload.serverInfo,
      tools: payload.tools,
      result: payload.result,
      durationMs: payload.durationMs ?? 0,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("外部 MCP 連線逾時，請稍後再試");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function buildExternalExecutionRecord(params: {
  server: ExternalMcpServerConfig;
  toolName: string;
  arguments: Record<string, unknown>;
  result: McpToolCallResult;
  durationMs: number;
}): McpExecutionRecord {
  const now = Date.now();
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? `ext-mcp-${crypto.randomUUID()}`
    : `ext-mcp-${now}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    id,
    toolName: params.toolName,
    arguments: params.arguments,
    result: params.result,
    isError: Boolean(params.result?.isError),
    durationMs: params.durationMs,
    timestamp: new Date(now).toISOString(),
    serverId: params.server.id,
    serverName: params.server.name,
    source: "external",
  };
}

function getScopedStorageKey(userId?: string): string {
  return userId ? `${LOCAL_STORAGE_KEY}:${userId}` : LOCAL_STORAGE_KEY;
}

function normalizeStoredServer(item: unknown): ExternalMcpServerConfig | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const rec = item as Record<string, unknown>;
  if (typeof rec.id !== "string" || !rec.id.trim()) return null;
  if (typeof rec.name !== "string" || !rec.name.trim()) return null;
  if (typeof rec.url !== "string" || !rec.url.trim()) return null;
  const headers = rec.headers && typeof rec.headers === "object" && !Array.isArray(rec.headers)
    ? sanitizeCustomHeaders(rec.headers as Record<string, string>)
    : undefined;
  const nowIso = new Date().toISOString();
  return {
    id: rec.id.trim(),
    name: rec.name.trim(),
    url: rec.url.trim(),
    transport: rec.transport === "sse" ? "sse" : "http",
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    enabled: typeof rec.enabled === "boolean" ? rec.enabled : true,
    requireConfirmation: typeof rec.requireConfirmation === "boolean" ? rec.requireConfirmation : false,
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : nowIso,
    updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : nowIso,
  };
}

export function loadLocalExternalMcpServers(userId?: string): ExternalMcpServerConfig[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(getScopedStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeStoredServer)
      .filter((entry): entry is ExternalMcpServerConfig => entry !== null);
  } catch {
    return [];
  }
}

export function saveLocalExternalMcpServers(servers: ExternalMcpServerConfig[], userId?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getScopedStorageKey(userId), JSON.stringify(servers));
  } catch {
    // Ignore storage quota errors
  }
}
