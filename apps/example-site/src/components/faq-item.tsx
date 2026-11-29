"use client";

import { EditableText } from "@davimurta/stilus-next/client";
import type { EditableTextValue } from "@davimurta/stilus-next";
import { useState } from "react";

/** A Client Component with editable texts: they come as props from the page (a Server Component). */
export function FaqItem({
  question,
  answer,
}: {
  question: EditableTextValue;
  answer: EditableTextValue;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="faq" aria-label="Pergunta frequente">
      <EditableText as="h2" text={question} />
      {open ? <EditableText as="p" text={answer} /> : null}
      <button type="button" className="link-button" onClick={() => setOpen(!open)}>
        {open ? "Ocultar resposta" : "Mostrar resposta"}
      </button>
    </section>
  );
}
