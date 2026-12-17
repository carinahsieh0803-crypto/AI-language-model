"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-Hant">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          background: "#0a0908",
          color: "#f5efe6",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <main
          role="alert"
          style={{
            maxWidth: "460px",
            width: "100%",
            padding: "28px",
            borderRadius: "16px",
            border: "1px solid rgba(255, 255, 255, 0.14)",
            background: "#161412",
            textAlign: "center",
          }}
        >
          <h1 style={{ fontSize: "20px", fontWeight: 700, marginBottom: "10px" }}>
            應用程式發生嚴重錯誤
          </h1>
          <p style={{ fontSize: "14px", opacity: 0.85, marginBottom: "20px", lineHeight: 1.6 }}>
            請重新載入以恢復正常運作。
          </p>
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
            重新載入
          </button>
        </main>
      </body>
    </html>
  );
}
