import { describe, expect, it } from "vitest";
import {
  burnPasswordCheck,
  createSecretBox,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from "./crypto.js";

const FAST = 10;

describe("passwords", () => {
  it("verifies the right password and refuses a wrong one", async () => {
    const hash = await hashPassword("correct horse battery", FAST);
    expect(hash).toMatch(/^scrypt\$10\$[\w-]{22}\$[\w-]{43}$/);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterY", hash)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same password", FAST)).not.toBe(
      await hashPassword("same password", FAST),
    );
  });

  it("uses the default cost of 2^17", async () => {
    expect(await hashPassword("x".repeat(12))).toMatch(/^scrypt\$17\$/);
  });

  it("treats Unicode forms of the same password as equal", async () => {
    const hash = await hashPassword("café-senha-longa", FAST);
    expect(await verifyPassword("café-senha-longa", hash)).toBe(true);
  });

  it("never matches a malformed or tampered hash", async () => {
    const hash = await hashPassword("a password here", FAST);
    for (const bad of [
      "",
      "plain",
      hash.replace("scrypt", "md5"),
      hash.replace("$10$", "$40$"),
      hash.slice(0, -4),
    ]) {
      expect(await verifyPassword("a password here", bad)).toBe(false);
    }
  });

  it("burns a password check for unknown emails", async () => {
    await expect(burnPasswordCheck("whatever", FAST)).resolves.toBeUndefined();
  });
});

describe("tokens", () => {
  it("are 32 random bytes and stored only as a hash", () => {
    const token = randomToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(randomToken()).not.toBe(token);
    expect(sha256(token)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("secret box", () => {
  const secret = "s".repeat(32);

  it("round-trips and never repeats a ciphertext", () => {
    const box = createSecretBox(secret);
    const sealed = box.seal("JBSWY3DPEHPK3PXP");
    expect(sealed).not.toContain("JBSWY3DPEHPK3PXP");
    expect(box.seal("JBSWY3DPEHPK3PXP")).not.toBe(sealed);
    expect(box.open(sealed)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("refuses a different STILUS_SECRET or a tampered value", () => {
    const sealed = createSecretBox(secret).seal("JBSWY3DPEHPK3PXP");
    expect(() => createSecretBox("t".repeat(32)).open(sealed)).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("other").toString("base64url");
    expect(() => createSecretBox(secret).open(parts.join("."))).toThrow();
  });

  it("requires a long STILUS_SECRET", () => {
    expect(() => createSecretBox("short")).toThrow(/at least 32/);
  });
});
