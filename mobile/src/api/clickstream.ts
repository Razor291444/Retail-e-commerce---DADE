import { environment } from "../config/environment";
import { createUuidV4 } from "../utils/format";
import { getStoredValue, setStoredValue } from "../utils/storage";

const SESSION_STORAGE_KEY = "remarket.clickstream_session_id";

async function getSessionId(): Promise<string> {
  const stored = await getStoredValue(SESSION_STORAGE_KEY);
  if (stored) return stored;
  const sessionId = createUuidV4();
  await setStoredValue(SESSION_STORAGE_KEY, sessionId);
  return sessionId;
}

export async function sendClickstreamEvent(event: "QR_SCAN" | "CART_ADD" | "PRODUCT_VIEW" | "CHECKOUT_STARTED", data: Record<string, unknown> = {}): Promise<void> {
  const endpoint = `${environment.gatewayUrl}/v1/clickstream-events`;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-ID": createUuidV4() },
      body: JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        data: { ...data, session_id: await getSessionId() },
      }),
    });
    if (!response.ok) console.warn(`Clickstream request failed (${response.status}).`);
  } catch (error) {
    console.warn("Clickstream request failed.", error);
  }
}
