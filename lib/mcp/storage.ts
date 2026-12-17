import { createClient } from "@/lib/supabase/client";
import {
  loadLocalExternalMcpServers,
  sanitizeCustomHeaders,
  saveLocalExternalMcpServers,
} from "./external";
import type { ExternalMcpServerConfig } from "./types";

type SupabaseMcpRow = {
  id: string;
  user_id?: string;
  name: string;
  url: string;
  transport: "http" | "sse";
  headers: Record<string, string> | null;
  enabled: boolean;
  require_confirmation: boolean;
  created_at: string;
  updated_at: string;
};

function rowToConfig(row: SupabaseMcpRow): ExternalMcpServerConfig {
  const safeHeaders = sanitizeCustomHeaders(row.headers ?? undefined);
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    transport: row.transport === "sse" ? "sse" : "http",
    headers: Object.keys(safeHeaders).length > 0 ? safeHeaders : undefined,
    enabled: Boolean(row.enabled),
    requireConfirmation: Boolean(row.require_confirmation),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function loadExternalMcpServers(): Promise<{
  servers: ExternalMcpServerConfig[];
  storage: "supabase" | "local";
}> {
  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      return { servers: loadLocalExternalMcpServers(), storage: "local" };
    }

    const { data, error } = await supabase
      .from("mcp_servers")
      .select("id,name,url,transport,headers,enabled,require_confirmation,created_at,updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true });

    if (error || !data) {
      return { servers: loadLocalExternalMcpServers(userId), storage: "local" };
    }

    const synced = (data as SupabaseMcpRow[]).map(rowToConfig);
    // Supabase is authoritative for authenticated users (prevents cross-user leakage & deleted-server resurrection)
    saveLocalExternalMcpServers(synced, userId);
    return { servers: synced, storage: "supabase" };
  } catch {
    return { servers: loadLocalExternalMcpServers(), storage: "local" };
  }
}

export async function upsertExternalMcpServer(
  server: ExternalMcpServerConfig,
  currentList: ExternalMcpServerConfig[],
): Promise<{ servers: ExternalMcpServerConfig[]; storage: "supabase" | "local" }> {
  const exists = currentList.some((item) => item.id === server.id);
  const nextList = exists
    ? currentList.map((item) => (item.id === server.id ? server : item))
    : [...currentList, server];

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    saveLocalExternalMcpServers(nextList, userId);
    if (!userId) {
      return { servers: nextList, storage: "local" };
    }

    const { error } = await supabase.from("mcp_servers").upsert({
      id: server.id,
      user_id: userId,
      name: server.name,
      url: server.url,
      transport: server.transport,
      headers: sanitizeCustomHeaders(server.headers),
      enabled: server.enabled,
      require_confirmation: server.requireConfirmation,
      created_at: server.createdAt,
      updated_at: server.updatedAt,
    });

    if (error) {
      return { servers: nextList, storage: "local" };
    }
    return { servers: nextList, storage: "supabase" };
  } catch {
    saveLocalExternalMcpServers(nextList);
    return { servers: nextList, storage: "local" };
  }
}

export async function removeExternalMcpServer(
  serverId: string,
  currentList: ExternalMcpServerConfig[],
): Promise<{ servers: ExternalMcpServerConfig[]; storage: "supabase" | "local" }> {
  const nextList = currentList.filter((item) => item.id !== serverId);

  try {
    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    saveLocalExternalMcpServers(nextList, userId);
    if (!userId) {
      return { servers: nextList, storage: "local" };
    }

    const { error } = await supabase
      .from("mcp_servers")
      .delete()
      .eq("id", serverId)
      .eq("user_id", userId);
    if (error) {
      return { servers: nextList, storage: "local" };
    }
    return { servers: nextList, storage: "supabase" };
  } catch {
    saveLocalExternalMcpServers(nextList);
    return { servers: nextList, storage: "local" };
  }
}
