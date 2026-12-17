import { createUuidV4 } from "../utils/format";
import { getStoredValue, setStoredValue } from "../utils/storage";
import { apiRequest } from "./httpClient";

const SESSION_STORAGE_KEY = "remarket.clickstream_session_id";

async function getSessionId(): Promise<string> {
  const stored = await getStoredValue(SESSION_STORAGE_KEY);
  if (stored) return stored;
  const sessionId = createUuidV4();
  await setStoredValue(SESSION_STORAGE_KEY, sessionId);
  return sessionId;
}

export async function sendClickstreamEvent(event: "QR_SCAN" | "CART_ADD" | "PRODUCT_VIEW" | "CHECKOUT_STARTED", data: Record<string, unknown> = {}): Promise<void> {
  await apiRequest("/clickstream-events", {
    method: "POST",
    body: JSON.stringify({ event, timestamp: new Date().toISOString(), session_id: await getSessionId(), data }),
  });
}
