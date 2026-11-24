import { environment } from "../config/environment";
import { createUuidV4 } from "../utils/format";

export async function sendClickstreamEvent(event: "QR_SCAN" | "CART_ADD" | "PRODUCT_VIEW", data: Record<string, unknown> = {}): Promise<void> {
  const endpoint = `${environment.gatewayUrl}/v1/clickstream-events`;
  void fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Request-ID": createUuidV4() },
    body: JSON.stringify({ event, timestamp: new Date().toISOString(), data }),
  }).catch(() => undefined);
}
