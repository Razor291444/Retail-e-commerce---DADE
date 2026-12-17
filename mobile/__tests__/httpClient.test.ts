import * as SecureStore from "expo-secure-store";
import { environment } from "../src/config/environment";
import { apiRequest } from "../src/api/httpClient";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const storage = new Map<string, string>();

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  } as Response;
}

describe("mobile API authentication", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    storage.clear();
    storage.set("remarket.access_token", "expired-access");
    storage.set("remarket.refresh_token", "refresh-token");
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(
      async (key: string) => storage.get(key) ?? null,
    );
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => void storage.set(key, value),
    );
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(
      async (key: string) => void storage.delete(key),
    );
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  it("refreshes through the auth prefix and retries the original request once", async () => {
    fetchMock
      .mockResolvedValueOnce(response(401, { detail: "expired" }))
      .mockResolvedValueOnce(response(200, {
        access_token: "current-access",
        refresh_token: "rotated-refresh",
        roles: ["customer"],
      }))
      .mockResolvedValueOnce(response(200, { ok: true }));

    await expect(apiRequest<{ ok: boolean }>("/api/orders")).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${environment.gatewayUrl}/v1/auth/refresh`,
    );
    expect(fetchMock.mock.calls[2][1].headers.get("Authorization")).toBe(
      "Bearer current-access",
    );
    expect(storage.get("remarket.refresh_token")).toBe("rotated-refresh");
  });

  it("forgets the session when the refresh is refused, then asks once without an account", async () => {
    fetchMock
      .mockResolvedValueOnce(response(401, { detail: "expired" }))
      .mockResolvedValueOnce(response(401, { detail: "invalid refresh" }))
      .mockResolvedValueOnce(response(200, { items: [] }));

    await expect(apiRequest("/inventory/availability")).resolves.toEqual({ items: [] });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1].headers.get("Authorization")).toBeNull();
    expect(storage.has("remarket.access_token")).toBe(false);
    expect(storage.has("remarket.refresh_token")).toBe(false);
  });

  it("does not loop when an anonymous request is refused", async () => {
    storage.clear();
    fetchMock.mockResolvedValue(response(401, { message: "Connectez-vous." }));

    await expect(apiRequest("/orders")).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
