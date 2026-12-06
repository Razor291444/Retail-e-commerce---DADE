import { createUuidV4 } from "../utils/format";
import { deleteStoredValue, getStoredValue, setStoredValue } from "../utils/storage";

const ORDER_KEY = "remarket.order.idempotency";

export async function getOrCreateOrderIdempotencyKey(): Promise<string> {
  const existing = await getStoredValue(ORDER_KEY);
  if (existing) return existing;
  const key = createUuidV4();
  await setStoredValue(ORDER_KEY, key);
  return key;
}

export async function clearOrderIdempotencyKey(status: number): Promise<void> {
  if ([201, 409, 422].includes(status)) await deleteStoredValue(ORDER_KEY);
}
