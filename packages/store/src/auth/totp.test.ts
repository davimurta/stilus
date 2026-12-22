import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from "./totp.js";

// RFC 6238 appendix B, SHA-1 key "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP", () => {
  it("matches the RFC 6238 test vectors", () => {
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [seconds, code] of vectors) {
      expect(totpCode(RFC_SECRET, totpStep(new Date(seconds * 1000)), 8)).toBe(code);
    }
  });

  it("round-trips base32", () => {
    const bytes = Buffer.from([0, 1, 2, 250, 255, 128, 64]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(() => base32Decode("not base32!")).toThrow();
  });

  it("generates 160-bit secrets", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
  });

  const now = new Date("2026-12-22T12:00:10Z");
  const step = totpStep(now);
  const secret = generateTotpSecret();

  it("accepts the current code and one step of drift each way", () => {
    expect(verifyTotp(secret, totpCode(secret, step), now, null)).toBe(step);
    expect(verifyTotp(secret, totpCode(secret, step - 1), now, null)).toBe(step - 1);
    expect(verifyTotp(secret, totpCode(secret, step + 1), now, null)).toBe(step + 1);
    expect(
      verifyTotp(
        secret,
        ` ${totpCode(secret, step).slice(0, 3)} ${totpCode(secret, step).slice(3)}`,
        now,
        null,
      ),
    ).toBe(step);
  });

  it("refuses older codes, wrong codes and junk", () => {
    expect(verifyTotp(secret, totpCode(secret, step - 2), now, null)).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step + 2), now, null)).toBeNull();
    expect(verifyTotp(secret, "12345", now, null)).toBeNull();
    expect(verifyTotp(secret, "abcdef", now, null)).toBeNull();
    expect(verifyTotp(generateTotpSecret(), totpCode(secret, step), now, null)).toBeNull();
  });

  it("never accepts the same code twice, nor one older than the last used", () => {
    expect(verifyTotp(secret, totpCode(secret, step), now, step)).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step - 1), now, step)).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step + 1), now, step)).toBe(step + 1);
  });

  it("builds the otpauth URI for the QR code", () => {
    expect(otpauthUri("Stilus (site.com)", "ana@site.com", "ABC")).toBe(
      "otpauth://totp/Stilus%20(site.com)%3Aana%40site.com?secret=ABC&issuer=Stilus+%28site.com%29&algorithm=SHA1&digits=6&period=30",
    );
  });
});
