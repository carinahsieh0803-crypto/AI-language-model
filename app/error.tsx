"use client";

import { useEffect } from "react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[AppErrorBoundary]", error);
  }, [error]);

  return (
    <main
      role="alert"
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        background: "var(--surface-page, #0a0908)",
        color: "var(--text-primary, #f5efe6)",
      }}
    >
      <div
        style={{
          maxWidth: "460px",
          width: "100%",
          padding: "28px",
          borderRadius: "16px",
          border: "1px solid rgba(255, 255, 255, 0.14)",
          background: "rgba(20, 18, 16, 0.92)",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: "20px", fontWeight: 700, marginBottom: "10px" }}>
          畫面暫時發生異常
        </h1>
        <p style={{ fontSize: "14px", opacity: 0.85, marginBottom: "20px", lineHeight: 1.6 }}>
          系統已攔截這次非預期錯誤，你的行事曆資料並未遺失。請點擊下方按鈕重新載入畫面。
        </p>
        <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              padding: "10px 18px",
              borderRadius: "10px",
              border: "none",
              background: "#d97706",
              color: "#fff",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            重新嘗試
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: "10px 18px",
              borderRadius: "10px",
              border: "1px solid rgba(255, 255, 255, 0.2)",
              background: "transparent",
              color: "inherit",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            重新整理頁面
          </button>
        </div>
      </div>
    </main>
  );
}
