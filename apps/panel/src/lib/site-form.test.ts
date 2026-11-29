import { describe, expect, it } from "vitest";
import { defaultRevalidateUrl, normalizeDomain, siteEnvBlock } from "./site-form";

describe("normalizeDomain", () => {
  it("strips scheme, path, case and spaces", () => {
    expect(normalizeDomain("  https://MeuSite.com.br/contato ")).toBe("meusite.com.br");
    expect(normalizeDomain("http://site.up.railway.app/")).toBe("site.up.railway.app");
    expect(normalizeDomain("exemplo.com.")).toBe("exemplo.com");
    expect(normalizeDomain("localhost:3100")).toBe("localhost:3100");
  });
});

describe("defaultRevalidateUrl", () => {
  it("points at the route stilus init generates", () => {
    expect(defaultRevalidateUrl("https://meusite.com.br/")).toBe(
      "https://meusite.com.br/api/stilus/revalidate",
    );
  });
});

describe("siteEnvBlock", () => {
  it("lists the site settings, leaving out the secrets that were not generated now", () => {
    expect(
      siteEnvBlock({
        siteId: "id-1",
        apiUrl: "https://painel.example.com",
        apiKey: "stilus_sk_x",
        revalidateSecret: "secret",
      }),
    ).toBe(
      [
        "STILUS_SITE_ID=id-1",
        "STILUS_API_URL=https://painel.example.com",
        "STILUS_SITE_KEY=stilus_sk_x",
        "STILUS_REVALIDATE_SECRET=secret",
      ].join("\n"),
    );
    expect(siteEnvBlock({ siteId: "id-1", apiUrl: "https://p", apiKey: "k" })).toBe(
      "STILUS_SITE_ID=id-1\nSTILUS_API_URL=https://p\nSTILUS_SITE_KEY=k",
    );
  });
});
