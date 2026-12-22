import { describe, expect, it, vi } from "vitest";
import { TEXTS_CACHE_TAG, loadDatabaseTextMap } from "./database-texts.js";
import { REVALIDATE_SECONDS } from "./fetch-texts.js";

const url = "postgres://user:s3cret@db.example.com/site";
const noCache = <T>(fn: () => Promise<T>) => fn;

describe("loadDatabaseTextMap", () => {
  it("returns the edited texts", async () => {
    const warn = vi.fn();
    const map = await loadDatabaseTextMap(url, {
      loadValues: async () => ({ "home.a": "Olá" }),
      cacheFn: noCache,
      warn,
    });
    expect(map).toEqual({ "home.a": "Olá" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("caches the whole map with the texts tag and the hourly safety net", async () => {
    const calls: unknown[][] = [];
    const cacheFn = <T>(fn: () => Promise<T>, ...rest: unknown[]) => {
      calls.push(rest);
      return fn;
    };
    await loadDatabaseTextMap(url, { loadValues: async () => ({}), cacheFn });
    expect(calls).toEqual([
      [["stilus-texts"], { tags: [TEXTS_CACHE_TAG], revalidate: REVALIDATE_SECONDS }],
    ]);
  });

  it("falls back to the defaults without leaking the URL when the database fails", async () => {
    const warn = vi.fn();
    const map = await loadDatabaseTextMap(url, {
      loadValues: async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.1:5432");
      },
      cacheFn: noCache,
      warn,
    });
    expect(map).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "[stilus] Database unreachable (connect ECONNREFUSED 10.0.0.1:5432). Using default texts.",
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("s3cret");
  });

  it("gives up after the timeout", async () => {
    const warn = vi.fn();
    const map = await loadDatabaseTextMap(url, {
      loadValues: () => new Promise(() => {}),
      cacheFn: noCache,
      timeoutMs: 20,
      warn,
    });
    expect(map).toBeNull();
    expect(warn.mock.calls[0]?.[0]).toMatch(/timed out after 20ms/);
  });
});
