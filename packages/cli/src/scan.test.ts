import { describe, expect, it } from "vitest";
import { scanSource } from "./scan.js";

const header = `import { Text, t } from "@davimurta/stilus-next";\n`;
const scan = (code: string, withHeader = true) =>
  scanSource("app/page.tsx", (withHeader ? header : "") + code);

describe("scanSource: <Text>", () => {
  it("finds the key, the default text and the description", () => {
    const result = scan(`
      export default function Page() {
        return (
          <Text as="h1" k="home.hero.title" description="Título principal">
            Consertos rápidos,
            feitos com cuidado
          </Text>
        );
      }`);
    expect(result.errors).toEqual([]);
    expect(result.texts).toEqual([
      {
        key: "home.hero.title",
        defaultValue: "Consertos rápidos, feitos com cuidado",
        description: "Título principal",
        kind: "line",
        location: { file: "app/page.tsx", line: 5 },
      },
    ]);
  });

  it.each([
    ["multiline", "multiline"],
    ["multiline={true}", "multiline"],
    ["multiline={false}", "line"],
  ])("reads %s", (prop, kind) => {
    const result = scan(`const a = <Text ${prop} k="about.body">Texto</Text>;`);
    expect(result.texts[0]?.kind).toBe(kind);
  });

  it("reads maxLength", () => {
    const result = scan(`const a = <Text maxLength={120} k="home.a">Oi</Text>;`);
    expect(result.errors).toEqual([]);
    expect(result.texts[0]).toMatchObject({ key: "home.a", maxLength: 120 });
    expect(scan(`const a = <Text k="home.a">Oi</Text>;`).texts[0]).not.toHaveProperty("maxLength");
  });

  it.each([
    [`maxLength={0}`],
    [`maxLength={10001}`],
    [`maxLength={1.5}`],
    [`maxLength="120"`],
    [`maxLength={limit}`],
  ])("rejects %s", (prop) => {
    const result = scan(`const a = <Text ${prop} k="home.a">Oi</Text>;`);
    expect(result.errors[0]?.message).toMatch(/maxLength must be a whole number from 1 to 10000/);
  });

  it("rejects a default text longer than its maxLength", () => {
    const result = scan(`const a = <Text maxLength={3} k="home.a">Olá!</Text>;`);
    expect(result.texts).toEqual([]);
    expect(result.errors[0]?.message).toMatch(/longer than its maxLength \(3\)/);
    // Counted in characters, not UTF-16 units.
    expect(scan(`const a = <Text maxLength={2} k="home.a">👍🏽</Text>;`).errors).toEqual([]);
  });

  it('accepts the key as {"literal"} and children as string expressions', () => {
    const result = scan(`const a = <Text k={"home.a"}>{"Olá"} mundo</Text>;`);
    expect(result.texts[0]).toMatchObject({ key: "home.a", defaultValue: "Olá mundo" });
  });

  it("follows an aliased import", () => {
    const result = scan(
      `import { Text as T } from "@davimurta/stilus-next";\nconst a = <T k="home.a">Oi</T>;`,
      false,
    );
    expect(result.texts.map((text) => text.key)).toEqual(["home.a"]);
  });

  it("ignores a Text component that does not come from @davimurta/stilus-next", () => {
    const result = scan(
      `import { Text } from "./ui";\nconst a = <Text k="home.a">Oi</Text>;`,
      false,
    );
    expect(result.texts).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  describe("errors", () => {
    const message = (code: string) => scan(code).errors.map((error) => error.message);

    it("rejects a key that is not a string literal", () => {
      expect(message("const k = 'home.a'; const a = <Text k={k}>Oi</Text>;")).toEqual([
        "The k prop of <Text> must be a string literal, or a template literal inside .map() over an `as const` list.",
      ]);
      expect(message("const a = <Text k={`home.${x}`}>Oi</Text>;")).toHaveLength(1);
    });

    it("rejects a missing key", () => {
      expect(message("const a = <Text>Oi</Text>;")).toEqual([
        "<Text> needs a k prop with the text key.",
      ]);
    });

    it("rejects an invalid key format", () => {
      expect(message('const a = <Text k="Home.Title">Oi</Text>;')[0]).toMatch(/Invalid key/);
    });

    it("rejects a missing or dynamic default text", () => {
      expect(message('const a = <Text k="home.a" />;')[0]).toMatch(/needs a default text/);
      expect(message('const a = <Text k="home.a">{name}</Text>;')[0]).toMatch(/plain text/);
      expect(message('const a = <Text k="home.a"><b>x</b></Text>;')[0]).toMatch(/plain text/);
    });

    it("rejects spread props", () => {
      expect(message('const a = <Text {...props} k="home.a">Oi</Text>;')[0]).toMatch(/Spread/);
    });

    it("reports the line of the problem", () => {
      const result = scan("\n\nconst a = <Text k={k}>Oi</Text>;");
      expect(result.errors[0]?.location).toEqual({ file: "app/page.tsx", line: 4 });
    });
  });
});

describe("scanSource: t()", () => {
  it("reads editableText() like t(), with multiline", () => {
    const result = scanSource(
      "app/page.tsx",
      `import { editableText as et } from "@davimurta/stilus-next";
const q = await et("home.faq.q1", "Atendem sábado?", { maxLength: 120 });
const a = await et("home.faq.a1", "Sim, até 12h.", { multiline: true, description: "Resposta" });`,
    );
    expect(result.errors).toEqual([]);
    expect(result.texts.map(({ location: _location, ...text }) => text)).toEqual([
      { key: "home.faq.q1", defaultValue: "Atendem sábado?", kind: "line", maxLength: 120 },
      {
        key: "home.faq.a1",
        defaultValue: "Sim, até 12h.",
        kind: "multiline",
        description: "Resposta",
      },
    ]);
  });

  it("accepts multiline only in editableText()", () => {
    expect(scan(`const a = t("home.a", "x", { multiline: true });`).errors[0]?.message).toMatch(
      /Unknown option of t\(\): multiline/,
    );
    const result = scanSource(
      "a.tsx",
      `import { editableText } from "@davimurta/stilus-next";\nconst a = editableText("home.a", "x", { multiline: yes });`,
    );
    expect(result.errors[0]?.message).toMatch(/multiline must be true or false/);
  });

  it("reads description and maxLength from the options", () => {
    const result = scan(
      `const a = t("home.meta.title", "Início", { description: "Título da aba", maxLength: 60 });`,
    );
    expect(result.errors).toEqual([]);
    expect(result.texts[0]).toMatchObject({
      key: "home.meta.title",
      description: "Título da aba",
      maxLength: 60,
    });
  });

  it.each([
    [`limits`, /must be an object literal/],
    [`{ maxLength: 0 }`, /maxLength must be a whole number/],
    [`{ description: name }`, /description must be a string literal/],
    [`{ color: "red" }`, /Unknown option of t\(\): color/],
    [`{ maxLength: 3 }`, /longer than its maxLength/],
  ])("rejects options %s", (options, message) => {
    const result = scan(`const a = t("home.a", "Início", ${options});`);
    expect(result.texts).toEqual([]);
    expect(result.errors[0]?.message).toMatch(message);
  });

  it("finds the key and the fallback", () => {
    const result = scan(`export async function generateMetadata() {
      return { title: await t("home.meta.title", "Início") };
    }`);
    expect(result.texts).toEqual([
      {
        key: "home.meta.title",
        defaultValue: "Início",
        kind: "line",
        location: { file: "app/page.tsx", line: 3 },
      },
    ]);
  });

  it("follows an aliased import", () => {
    const result = scan(
      `import { t as text } from "@davimurta/stilus-next";\nconst a = text("home.a", "x");`,
      false,
    );
    expect(result.texts.map((item) => item.key)).toEqual(["home.a"]);
  });

  it("ignores an unrelated t()", () => {
    const result = scan(`import { t } from "i18n";\nconst a = t(key, value);`, false);
    expect(result.errors).toEqual([]);
    expect(result.texts).toEqual([]);
  });

  it("rejects non-literal arguments", () => {
    expect(scan("t(key, 'x');").errors[0]?.message).toMatch(/first argument/);
    expect(scan("t('home.a', fallback);").errors[0]?.message).toMatch(/second argument/);
    expect(scan("t('home.a');").errors[0]?.message).toMatch(/second argument/);
  });
});
