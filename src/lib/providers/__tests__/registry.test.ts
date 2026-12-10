import { afterEach, describe, expect, it, vi } from "vitest";

describe("providers()", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("treats an empty provider variable as unset, not as a provider named \"\"", async () => {
    vi.stubEnv("VERITY_MARKET_PROVIDER", "");
    vi.stubEnv("VERITY_OPTIONS_PROVIDER", "  ");
    const { providers } = await import("../registry");
    expect(() => providers()).not.toThrow();
  });

  it("still refuses a provider name that is not registered", async () => {
    vi.stubEnv("VERITY_MARKET_PROVIDER", "nonexistent");
    const { providers } = await import("../registry");
    expect(() => providers()).toThrow(/not a registered provider/);
  });
});
