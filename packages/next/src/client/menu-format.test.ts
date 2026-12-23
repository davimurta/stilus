import { describe, expect, it } from "vitest";
import {
  describeActivity,
  filterTexts,
  formatDate,
  groupByPage,
  lengthLabel,
  type MenuText,
} from "./menu-format.js";

const text = (key: string, value: string, extra: Partial<MenuText> = {}): MenuText => ({
  key,
  page: null,
  description: null,
  defaultValue: value,
  value,
  edited: false,
  multiline: false,
  maxLength: null,
  updatedAt: "2026-12-22T12:00:00Z",
  ...extra,
});

describe("menu helpers", () => {
  const texts = [
    text("home.hero.title", "Consertos rápidos"),
    text("home.faq.answer-1", "Atendemos sábado", { description: "Resposta da FAQ" }),
    text("about.title", "Sobre nós", { page: "sobre" }),
  ];

  it("filters by every word, ignoring accents and case", () => {
    expect(filterTexts(texts, "").map((t) => t.key)).toHaveLength(3);
    expect(filterTexts(texts, "RAPIDOS").map((t) => t.key)).toEqual(["home.hero.title"]);
    expect(filterTexts(texts, "faq sabado").map((t) => t.key)).toEqual(["home.faq.answer-1"]);
    expect(filterTexts(texts, "resposta")).toHaveLength(1);
    expect(filterTexts(texts, "nada disso")).toEqual([]);
  });

  it("groups by page, falling back to the key's first segment", () => {
    expect(groupByPage(texts).map((g) => [g.page, g.texts.length])).toEqual([
      ["home", 2],
      ["sobre", 1],
    ]);
  });

  it("formats dates in Brasília time", () => {
    expect(formatDate("2026-12-22T15:30:00Z")).toBe("22/12/2026, 12:30");
    expect(formatDate(null)).toBe("");
    expect(formatDate("not a date")).toBe("");
  });

  it("describes audit entries in Portuguese", () => {
    const entry = (action: string, detail: Record<string, unknown> = {}) => ({
      id: "1",
      action,
      email: null,
      detail,
      ip: null,
      createdAt: "2026-12-22T12:00:00Z",
    });
    expect(describeActivity(entry("text.updated", { key: "home.title" }))).toBe(
      "Editou home.title",
    );
    expect(describeActivity(entry("login.failed", { step: "password", email: "a@b.co" }))).toBe(
      "Senha errada para a@b.co",
    );
    expect(describeActivity(entry("login.failed", { step: "code", email: "a@b.co" }))).toBe(
      "Código errado para a@b.co",
    );
    expect(describeActivity(entry("editor.reset", { email: "a@b.co", twoFactor: true }))).toBe(
      "Redefiniu senha e 2FA de a@b.co",
    );
    expect(describeActivity(entry("login.succeeded", { method: "recovery" }))).toBe(
      "Entrou com um código de recuperação",
    );
    expect(describeActivity(entry("login.succeeded", { method: "totp" }))).toBe("Entrou");
    expect(describeActivity(entry("two_factor.changed"))).toBe("Trocou o app autenticador");
    expect(describeActivity(entry("texts.imported", { count: 3 }))).toBe(
      "Importou 3 textos do painel",
    );
    expect(describeActivity(entry("something.new"))).toBe("something.new");
  });

  it("labels lengths with and without a limit", () => {
    expect(lengthLabel("👍👍", 1)).toEqual({ label: "2 / 1", over: true });
    expect(lengthLabel("abc", null)).toEqual({ label: "3 caracteres", over: false });
  });
});
