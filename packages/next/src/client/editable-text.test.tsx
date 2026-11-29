import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditableText } from "./editable-text.js";

describe("EditableText", () => {
  it("renders the value with the editor attributes", () => {
    const html = renderToStaticMarkup(
      <EditableText
        as="h3"
        className="question"
        text={{ k: "home.faq.q1", value: "Atendem sábado?", maxLength: 120 }}
      />,
    );
    expect(html).toBe(
      '<h3 class="question" data-stilus-key="home.faq.q1" data-stilus-max="120">Atendem sábado?</h3>',
    );
  });

  it("renders line breaks of multiline texts and escapes the value", () => {
    const html = renderToStaticMarkup(
      <EditableText text={{ k: "home.faq.a1", value: "Sim\n<b>até 12h</b>", multiline: true }} />,
    );
    expect(html).toBe(
      '<span data-stilus-key="home.faq.a1" data-stilus-multiline="">Sim<br/>&lt;b&gt;até 12h&lt;/b&gt;</span>',
    );
  });

  it("never forwards dangerouslySetInnerHTML nor children", () => {
    const props = {
      text: { k: "home.a", value: "Valor" },
      dangerouslySetInnerHTML: { __html: "<img src=x>" },
      children: "outro",
    } as unknown as Parameters<typeof EditableText>[0];
    expect(renderToStaticMarkup(<EditableText {...props} />)).toBe(
      '<span data-stilus-key="home.a">Valor</span>',
    );
  });
});
