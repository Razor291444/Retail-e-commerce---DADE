import * as SecureStore from "expo-secure-store";
import { clearOrderIdempotencyKey, getOrCreateOrderIdempotencyKey } from "../src/api/idempotency";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

describe("order idempotency", () => {
  beforeEach(() => jest.clearAllMocks());
  it("persists and reuses an existing key", async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue("existing-key");
    await expect(getOrCreateOrderIdempotencyKey()).resolves.toBe("existing-key");
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
  it("clears a key only after a definitive response", async () => {
    await clearOrderIdempotencyKey(503);
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    await clearOrderIdempotencyKey(201);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
  });
});
