"use client";

import { messages } from "./messages.js";

/** Draws the QR modules ("1" dark, "0" light) as one SVG path: no HTML from the server. */
export function QrCode({ rows, className }: { rows: string[]; className?: string | undefined }) {
  const size = rows.length;
  const quiet = 2;
  let d = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1)
      if (row[x] === "1") d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  });
  return (
    <svg
      className={className}
      viewBox={`0 0 ${size + quiet * 2} ${size + quiet * 2}`}
      role="img"
      aria-label={messages.qrLabel}
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The authenticator key in groups of four, easier to type. */
export function groupKey(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export function recoveryFile(codes: string[], host: string): string {
  return [
    `Stilus: códigos de recuperação (${host})`,
    "Cada código funciona uma vez. Guarde em um lugar seguro.",
    "",
    ...codes,
    "",
  ].join("\n");
}
