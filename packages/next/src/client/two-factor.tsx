"use client";

import { messages } from "./messages.js";

const QUIET = 2;

/** The QR modules ("1" dark, "0" light) as one SVG path, with a quiet zone of 2 modules. */
export function qrPath(rows: string[]): { d: string; viewBox: string } {
  let d = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1)
      if (row[x] === "1") d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  });
  const side = rows.length + QUIET * 2;
  return { d, viewBox: `0 0 ${side} ${side}` };
}

/** Draws the QR code as one SVG path: no HTML from the server. */
export function QrCode({ rows, className }: { rows: string[]; className?: string | undefined }) {
  const { d, viewBox } = qrPath(rows);
  return (
    <svg
      className={className}
      viewBox={viewBox}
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
