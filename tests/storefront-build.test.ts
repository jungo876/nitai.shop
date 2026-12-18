import { afterEach, describe, expect, it, vi } from "vitest";

const getStoreSettings = vi.fn();
vi.mock("@/server/settings", () => ({ getStoreSettings, publicSettings: (s: unknown) => s }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  getStoreSettings.mockReset();
});

describe("page data while Netlify builds the site", () => {
  it("gives up on a database that never answers, so publishing is not blocked", async () => {
    vi.useFakeTimers();
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.stubEnv("NETLIFY", "true");
    getStoreSettings.mockReturnValue(new Promise(() => {}));
    const { loadSettings } = await import("@/server/storefront");
    const result = loadSettings();
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(result).resolves.toBeNull();
  });

  it("uses the data when the database answers", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.stubEnv("NETLIFY", "true");
    getStoreSettings.mockResolvedValue({ store_name: "NCK Agro" });
    const { loadSettings } = await import("@/server/storefront");
    await expect(loadSettings()).resolves.toEqual({ store_name: "NCK Agro" });
  });

  it("still reports errors on the running site, so the last good page is kept", async () => {
    getStoreSettings.mockRejectedValue(new Error("down"));
    const { loadSettings } = await import("@/server/storefront");
    await expect(loadSettings()).rejects.toThrow("down");
  });
});
