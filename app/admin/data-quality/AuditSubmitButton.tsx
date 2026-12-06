"use client";

import { useFormStatus } from "react-dom";

export default function AuditSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-live="polite"
      style={{
        padding: "10px 16px",
        borderRadius: 8,
        border: "1px solid #cbd5e1",
        background: pending ? "#e2e8f0" : "white",
        color: "#172033",
        cursor: pending ? "wait" : "pointer",
        opacity: pending ? 0.75 : 1,
      }}
    >
      {pending ? "正在執行稽核並寫入異常，請稍候…" : "執行品質稽核並記錄異常"}
    </button>
  );
}
