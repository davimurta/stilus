import { createElement, type ComponentPropsWithoutRef, type ElementType } from "react";
import { editorAttributes, withLineBreaks } from "./render.js";
import { t } from "./server.js";

type TextOwnProps<T extends ElementType> = {
  /** Text key, e.g. `home.hero.title`. */
  k: string;
  /** Default text, rendered when the API has no value or is unavailable. */
  children: string;
  /** Element to render. Defaults to `span`. */
  as?: T;
  /** Shown to editors; read by the CLI. Not rendered. */
  description?: string;
  /** Allows line breaks (rendered as <br>). Read by the CLI; tells the editor to accept them. */
  multiline?: boolean;
  /** Character limit. Read by the CLI (enforced by the API) and shown live in the editor. */
  maxLength?: number;
};

export type TextProps<T extends ElementType = "span"> = TextOwnProps<T> &
  Omit<ComponentPropsWithoutRef<T>, keyof TextOwnProps<T> | "dangerouslySetInnerHTML">;

/**
 * Editable text. Renders `<as data-stilus-key="k">value</as>` on the server.
 * The value is passed as a React child, so it is always escaped (plain text only).
 */
export async function Text<T extends ElementType = "span">({
  k,
  children,
  as,
  // Removed so they never reach the DOM.
  description,
  multiline,
  maxLength,
  ...rest
}: TextProps<T>) {
  const value = await t(k, children);
  // Also stripped at runtime: the value must never be interpreted as HTML.
  const { dangerouslySetInnerHTML, ...safeProps } = rest as Record<string, unknown>;
  return createElement(
    as ?? "span",
    { ...safeProps, ...editorAttributes(k, { multiline, maxLength }) },
    withLineBreaks(value),
  );
}
