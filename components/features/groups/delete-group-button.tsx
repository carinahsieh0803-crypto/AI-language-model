"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n";

// 建立者看到「刪除小組」的效果，其他成員則是退出小組
export function DeleteGroupButton({ groupId, groupName }: { groupId: string; groupName: string }) {
  const [busy, setBusy] = useState(false);
  const { t } = useLanguage();

  async function handleClick() {
    if (busy) return;
    setBusy(true);
    let reloading = false;
    try {
      const supabase = createClient();
      const { data: auth, error: authError } = await supabase.auth.getUser();
      const { data: group, error: readError } = await supabase.from("groups").select("owner_id").eq("id", groupId).single();
      if (authError || readError || !auth.user || !group) {
        window.alert(t("dg.readFail", { msg: authError?.message ?? readError?.message ?? t("dg.reLogin") }));
        return;
      }
      const message = group.owner_id === auth.user.id
        ? t("dg.confirmDelete", { name: groupName })
        : t("dg.confirmLeave", { name: groupName });
      if (!window.confirm(message)) return;
      const { error } = await supabase.rpc("app_remove_group", { target_group: groupId });
      if (error) { window.alert(t("dg.fail", { msg: error.message })); return; }
      reloading = true;
      window.location.reload();
    } catch (err) {
      window.alert(t("dg.fail", { msg: err instanceof Error ? err.message : t("dg.reLogin") }));
    } finally {
      if (!reloading) setBusy(false);
    }
  }

  return (
    <button type="button" className="button secondary" disabled={busy} onClick={handleClick}>
      {busy ? t("dg.busy") : t("dg.button")}
    </button>
  );
}