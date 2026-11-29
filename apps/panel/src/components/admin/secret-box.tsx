"use client";

import { useState } from "react";
import { messages } from "@/lib/messages";

/** A value shown once (settings or password), with a copy button. */
export function SecretBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const rows = value.split("\n").length;
  return (
    <div className="secret-box">
      <p className="secret-label">{label}</p>
      <textarea
        aria-label={label}
        readOnly
        rows={Math.max(rows, 1)}
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        spellCheck={false}
      />
      <button
        type="button"
        className="secondary"
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(true);
        }}
      >
        {copied ? messages.admin.copied : messages.admin.copy}
      </button>
    </div>
  );
}
