import { describe, expect, it } from "vitest";
import { checkPasswordPolicy } from "./password-policy.js";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "./recovery.js";

describe("recovery codes", () => {
  it("generates 10 distinct codes without look-alike characters", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/);
  });

  it("hashes the same code typed differently to the same value", () => {
    expect(hashRecoveryCode("abcde-fghjk")).toBe(hashRecoveryCode(" ABCDE FGHJK "));
    expect(hashRecoveryCode("abcde-fghjk")).not.toBe(hashRecoveryCode("abcde-fghjm"));
  });

  it("tells recovery codes from 6-digit codes", () => {
    expect(looksLikeRecoveryCode("abcde-fghjk")).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    expect(looksLikeRecoveryCode("1234567890")).toBe(false);
  });
});

describe("password policy", () => {
  it("needs 12 to 128 characters and not the email", () => {
    expect(checkPasswordPolicy("short", "a@b.co")).toBe("too_short");
    expect(checkPasswordPolicy("x".repeat(129), "a@b.co")).toBe("too_long");
    expect(checkPasswordPolicy("Ana@Example.com", "ana@example.com")).toBe("same_as_email");
    expect(checkPasswordPolicy("uma frase longa o bastante", "a@b.co")).toBeNull();
  });
});
