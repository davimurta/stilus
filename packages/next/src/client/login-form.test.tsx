import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LoginForm, safePath } from "./login-form.js";

describe("LoginForm", () => {
  it("renders a self-contained, styled login page by default", () => {
    const html = renderToStaticMarkup(<LoginForm />);
    expect(html).toContain('class="stilus-login"');
    expect(html).toContain("<style>");
    expect(html).toContain('aria-label="Entrar para editar"');
    expect(html).toContain("Use sua conta do Stilus para editar os textos deste site.");
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toMatch(/class="stilus-login__input".*type="email".*name="email"/);
    expect(inputs[1]).toMatch(/class="stilus-login__input".*type="password".*name="password"/);
  });

  it("scopes every style rule under .stilus-login, so it cannot leak into the site", () => {
    const html = renderToStaticMarkup(<LoginForm />);
    const css = html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>"));
    const selectors = css
      .split("}")
      .map((rule) => rule.split("{")[0]?.trim())
      .filter((selector): selector is string => Boolean(selector));
    expect(selectors.length).toBeGreaterThan(5);
    for (const selector of selectors) {
      for (const part of selector.split(",")) expect(part.trim()).toMatch(/^\.stilus-login/);
    }
  });

  it("renders only the bare form with unstyled", () => {
    const html = renderToStaticMarkup(<LoginForm unstyled />);
    expect(html).not.toContain("<style>");
    expect(html).not.toContain("class=");
    expect(html.startsWith("<form")).toBe(true);
    expect(html).toContain('aria-label="Entrar para editar"');
    expect(html).toContain('name="email"');
    expect(html).toContain('name="password"');
  });
});

describe("forgot password link", () => {
  it("is shown only with forgotPasswordHref", () => {
    expect(renderToStaticMarkup(<LoginForm />)).not.toContain("Esqueci minha senha");
    const html = renderToStaticMarkup(
      <LoginForm forgotPasswordHref="https://painel.example.com/recuperar-senha" />,
    );
    expect(html).toContain(
      'href="https://painel.example.com/recuperar-senha">Esqueci minha senha</a>',
    );
  });
});

describe("safePath", () => {
  it("accepts same-site paths only", () => {
    expect(safePath("/sobre")).toBe("/sobre");
    expect(safePath(undefined)).toBe("/");
    expect(safePath("https://evil.example")).toBe("/");
    expect(safePath("//evil.example")).toBe("/");
  });
});
