import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LoginForm, LoginView, safePath } from "./login-form.js";
import { QrCode, groupKey, recoveryFile } from "./two-factor.js";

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

describe("forgot password", () => {
  it("explains who can reset the access without forgotPasswordHref", () => {
    const html = renderToStaticMarkup(<LoginForm />);
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Esqueci minha senha<\/summary>/);
    expect(html).toContain("Peça ao dono do site uma senha temporária");
    expect(html).not.toContain("<a ");
  });

  it("links to the panel with forgotPasswordHref", () => {
    const html = renderToStaticMarkup(
      <LoginForm forgotPasswordHref="https://painel.example.com/recuperar-senha" />,
    );
    expect(html).toContain(
      'href="https://painel.example.com/recuperar-senha">Esqueci minha senha</a>',
    );
  });
});

describe("after a recovery code", () => {
  it("says how many codes are left and how to replace the authenticator", () => {
    const html = renderToStaticMarkup(<LoginView step={{ name: "recovery-used", left: 3 }} />);
    expect(html).toContain("Você entrou com um código de recuperação");
    expect(html).toContain("Restam 3.");
    expect(html).toContain("Trocar app autenticador");
    expect(html).toContain(">Continuar</button>");
    expect(renderToStaticMarkup(<LoginView step={{ name: "recovery-used", left: 0 }} />)).toContain(
      "Esse era o último código",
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

const enrollment = {
  secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
  qr: ["101", "010", "111"],
  email: "a@b.co",
};

describe("two-factor step", () => {
  it("shows the QR code, the grouped key and a one-time-code field when enrolling", () => {
    const html = renderToStaticMarkup(
      <LoginView
        step={{ name: "two-factor", mode: "enroll", mustChangePassword: false, enrollment }}
      />,
    );
    expect(html).toContain("Verificação em duas etapas");
    expect(html).toContain('role="img" aria-label="QR code para o app autenticador"');
    expect(html).toContain("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP");
    expect(html).toMatch(/<input[^>]*autoComplete="one-time-code"[^>]*name="code"/);
    expect(html).not.toContain('name="newPassword"');
    expect(html).toContain(">Voltar</button>");
  });

  it("waits for the QR code before allowing a confirmation", () => {
    const html = renderToStaticMarkup(
      <LoginView
        step={{ name: "two-factor", mode: "enroll", mustChangePassword: false, enrollment: null }}
      />,
    );
    expect(html).toContain("Gerando QR code…");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it("asks for a new password twice when required", () => {
    const html = renderToStaticMarkup(
      <LoginView
        step={{ name: "two-factor", mode: "verify", mustChangePassword: true, enrollment: null }}
      />,
    );
    expect(html).toMatch(
      /type="password"[^>]*autoComplete="new-password"[^>]*minLength="12"[^>]*name="newPassword"/,
    );
    expect(html).toContain('name="repeatPassword"');
  });

  it("accepts a recovery code when verifying, without a QR code", () => {
    const html = renderToStaticMarkup(
      <LoginView
        step={{ name: "two-factor", mode: "verify", mustChangePassword: false, enrollment: null }}
      />,
    );
    expect(html).toContain("Digite o código de 6 dígitos");
    expect(html).toContain("códigos de recuperação");
    expect(html).not.toContain('<svg viewBox="0 0 7');
    expect(html).not.toContain('name="newPassword"');
  });
});

describe("recovery codes step", () => {
  it("lists the codes and needs a confirmation that they were saved", () => {
    const codes = Array.from({ length: 10 }, (_, i) => `aaaa${i}-bbbbb`);
    const html = renderToStaticMarkup(<LoginView step={{ name: "recovery-codes", codes }} />);
    expect(html).toContain("Guarde seus códigos de recuperação");
    expect(html.match(/<li><code>/g)).toHaveLength(10);
    expect(html).toMatch(/<input type="checkbox" required="" name="saved"/);
    expect(html).toContain(">Continuar</button>");
    expect(html).toContain(">Baixar .txt</button>");
  });
});

describe("two-factor helpers", () => {
  it("draws one square per dark module", () => {
    const html = renderToStaticMarkup(<QrCode rows={["10", "01"]} />);
    expect(html).toContain('viewBox="0 0 6 6"');
    expect(html.match(/h1v1h-1z/g)).toHaveLength(2);
  });

  it("groups the key and writes the recovery file", () => {
    expect(groupKey("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
    expect(recoveryFile(["a-b", "c-d"], "site.test")).toBe(
      "Stilus: códigos de recuperação (site.test)\nCada código funciona uma vez. Guarde em um lugar seguro.\n\na-b\nc-d\n",
    );
  });
});
