"use client";

import { createElement, type ComponentPropsWithoutRef, type ElementType } from "react";
import { editorAttributes, withLineBreaks } from "../render.js";
import type { EditableTextValue } from "../server.js";

type EditableTextOwnProps<T extends ElementType> = {
  /** The result of `await editableText(key, default, options)` from a Server Component. */
  text: EditableTextValue;
  /** Element to render. Defaults to `span`. */
  as?: T;
};

export type EditableTextProps<T extends ElementType = "span"> = EditableTextOwnProps<T> &
  Omit<ComponentPropsWithoutRef<T>, keyof EditableTextOwnProps<T> | "dangerouslySetInnerHTML">;

/**
 * Editable text inside a Client Component. Renders like `<Text>` (plain text, line breaks as
 * <br>), with the attributes the editor needs, so it is clickable in edit mode.
 */
export function EditableText<T extends ElementType = "span">({
  text,
  as,
  ...rest
}: EditableTextProps<T>) {
  // Stripped at runtime too: the value must never be interpreted as HTML.
  const { dangerouslySetInnerHTML, children, ...safeProps } = rest as Record<string, unknown>;
  return createElement(
    as ?? "span",
    { ...safeProps, ...editorAttributes(text.k, text) },
    withLineBreaks(text.value),
  );
}
