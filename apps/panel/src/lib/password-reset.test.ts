import { describe, expect, it } from "vitest";
import { resetPasswordEmail, resetPasswordUrl } from "./password-reset";

describe("resetPasswordUrl", () => {
  it("points at the panel page with the token", () => {
    expect(resetPasswordUrl("https://painel.example.com/", "abc 123")).toBe(
      "https://painel.example.com/redefinir-senha?token=abc%20123",
    );
  });
});

describe("resetPasswordEmail", () => {
  it("has the link in text and html, says how long it lasts, and escapes the name", () => {
    const url = "https://painel.example.com/redefinir-senha?token=t0k3n";
    const email = resetPasswordEmail({ to: "ana@example.com", name: "Ana <b>", url });
    expect(email.to).toBe("ana@example.com");
    expect(email.subject).toBe("Redefinir sua senha do Stilus");
    expect(email.text).toContain(url);
    expect(email.text).toContain("60 minutos");
    expect(email.html).toContain(`href="${url}"`);
    expect(email.html).toContain("Ana &#60;b&#62;");
    expect(email.html).not.toContain("<b>");
  });
});
