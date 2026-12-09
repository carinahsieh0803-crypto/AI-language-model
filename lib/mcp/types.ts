import type { BusyByDate, StudySession } from "../study-plan";
import type { TimeRange } from "../schedules";

export type JsonSchemaProperty = {
  type: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: JsonSchemaProperty;
  default?: unknown;
};

export type McpToolInputSchema = {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
};

export type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: McpToolInputSchema;
};

export type McpTextContent = {
  type: "text";
  text: string;
};

export type McpToolCallResult = {
  content: McpTextContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type McpExecutionRecord = {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  result: McpToolCallResult;
  isError: boolean;
  durationMs: number;
  timestamp: string;
};

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcError = {
  code: number;
  message: string;
  data?: unknown;
};

export type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
};

export type McpScheduleEvent = {
  id: string;
  title: string;
  date: string;
  start: number;
  end: number;
  category?: string;
  group?: boolean;
  masked?: boolean;
  locked?: boolean;
};

export type McpExecutionContext = {
  now?: Date;
  viewDateKeys?: string[];
  categoryNames?: string[];
  busyByDate?: BusyByDate;
  busyFor?: (dateKey: string) => TimeRange[][];
  events?: McpScheduleEvent[];
  studySessions?: StudySession[];
  completedStudyIds?: string[];
  defaultTitle?: string;
};
