import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "./email";

const email = { to: "ana@example.com", subject: "Assunto", text: "Texto", html: "<p>Texto</p>" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  it("posts to Resend with the key and the sender", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendEmail(email, {
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "Stilus <nao-responda@stilus.dev>",
    });

    expect(result).toEqual({ sent: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer re_test");
    expect(JSON.parse(String(init.body))).toEqual({
      from: "Stilus <nao-responda@stilus.dev>",
      ...email,
    });
  });

  it("reports a Resend error without throwing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad", { status: 422 })),
    );
    expect(await sendEmail(email, { RESEND_API_KEY: "re_test" })).toEqual({
      sent: false,
      reason: "Resend answered 422",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    expect(await sendEmail(email, { RESEND_API_KEY: "re_test" })).toEqual({
      sent: false,
      reason: "error",
    });
  });

  it("writes to the outbox file without a key", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "stilus-outbox-")), "outbox.jsonl");
    await sendEmail(email, { EMAIL_OUTBOX_FILE: file });
    await sendEmail({ ...email, to: "bia@example.com" }, { EMAIL_OUTBOX_FILE: file });
    const lines = (await readFile(file, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines.map((line) => line.to)).toEqual(["ana@example.com", "bia@example.com"]);
  });

  it("only warns when nothing is configured", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await sendEmail(email, {})).toEqual({ sent: false, reason: "not configured" });
    expect(warn).toHaveBeenCalledOnce();
  });
});
