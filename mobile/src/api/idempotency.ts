import * as SecureStore from "expo-secure-store";
import { createUuidV4 } from "../utils/format";

const ORDER_KEY = "remarket.order.idempotency";

export async function getOrCreateOrderIdempotencyKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(ORDER_KEY);
  if (existing) return existing;
  const key = createUuidV4();
  await SecureStore.setItemAsync(ORDER_KEY, key);
  return key;
}

export async function clearOrderIdempotencyKey(status: number): Promise<void> {
  if ([201, 409, 422].includes(status)) await SecureStore.deleteItemAsync(ORDER_KEY);
}
