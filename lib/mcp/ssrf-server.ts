import "server-only";
import { lookup } from "node:dns/promises";
import { isPrivateOrReservedIp, validateServerEgressUrl } from "./external";

export async function assertServerEgressSafe(
  rawUrl: string,
  allowedLocalDemoOrigin?: string,
): Promise<URL> {
  const staticCheck = validateServerEgressUrl(rawUrl, allowedLocalDemoOrigin);
  if (!staticCheck.ok) {
    throw new Error(staticCheck.error);
  }

  const parsed = staticCheck.url;
  // Allow explicit same-origin local demo endpoint without blocking loopback DNS
  if (
    allowedLocalDemoOrigin
    && parsed.origin === allowedLocalDemoOrigin
    && parsed.pathname === "/api/mcp/demo"
  ) {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  let records: Array<{ address: string }>;
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("無法解析 MCP Server 主機名稱");
  }

  if (!records || records.length === 0) {
    throw new Error("找不到 MCP Server 的有效 IP 位址");
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("安全政策阻擋連線至內部網路或保留 IP 位址");
    }
  }

  return parsed;
}
