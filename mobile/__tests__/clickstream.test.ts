import * as SecureStore from "expo-secure-store";
import { sendClickstreamEvent } from "../src/api/clickstream";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

describe("clickstream session identity", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 202,
      headers: new Headers(),
      text: async () => '{"status":"accepted"}',
    }) as jest.MockedFunction<typeof fetch>;
  });

  it("uses one persisted session for cart and checkout events", async () => {
    const stored = new Map<string, string>();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(
      async (key: string) => stored.get(key) ?? null,
    );
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => void stored.set(key, value),
    );

    await sendClickstreamEvent("CART_ADD", { productId: 7 });
    await sendClickstreamEvent("CHECKOUT_STARTED");

    const requests = (global.fetch as jest.Mock).mock.calls;
    const cartEvent = JSON.parse(requests[0][1].body as string);
    const checkoutEvent = JSON.parse(requests[1][1].body as string);
    expect(cartEvent.event).toBe("CART_ADD");
    expect(checkoutEvent.event).toBe("CHECKOUT_STARTED");
    expect(cartEvent.session_id).toBe(checkoutEvent.session_id);
    expect(stored.has("remarket.clickstream_session_id")).toBe(true);
  });
});
