// Runtime validation coverage for: same-origin API request routing
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestJson } from "./httpClient";

describe("requestJson", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends login requests through the same-origin Vite API proxy", async () => {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null },
    });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "test-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await requestJson("/auth/login", { method: "POST", body: "{}" });

    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/auth/login",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
