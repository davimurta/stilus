import { Fragment, createElement, type ReactNode } from "react";

/** Line breaks of multiline texts become <br> elements; the text itself stays plain. */
export function withLineBreaks(value: string): ReactNode {
  if (!value.includes("\n")) return value;
  return value
    .split("\n")
    .map((line, index) =>
      createElement(Fragment, { key: index }, index > 0 ? createElement("br") : null, line),
    );
}

/** Attributes the editor overlay reads: the key, whether line breaks are allowed, the limit. */
export function editorAttributes(
  key: string,
  options: { multiline?: boolean | undefined; maxLength?: number | undefined } = {},
): Record<string, string> {
  const attributes: Record<string, string> = { "data-stilus-key": key };
  if (options.multiline) attributes["data-stilus-multiline"] = "";
  if (options.maxLength !== undefined) attributes["data-stilus-max"] = String(options.maxLength);
  return attributes;
}
