import { createBrowserClient } from "@supabase/ssr";

const DEFAULT_SUPABASE_URL = "https://gzuuqmdxjiwmfbpniryn.supabase.co";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JBhpJjR8C_1PtIgMQIgBMQ_f55dLn-0";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY,
  );
}
