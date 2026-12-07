import { environment } from "../config/environment";
import { createUuidV4 } from "../utils/format";
import { getAccessToken } from "./httpClient";

export const GET_CATALOG_CURSOR = `
  query GetCatalog($first: Int!, $after: String, $category: String, $search: String, $onlyB2b: Boolean) {
    catalog(first: $first, after: $after, category: $category, search: $search, onlyB2b: $onlyB2b) {
      pageInfo { hasNextPage endCursor }
      edges { node { productId barcode name category priceCents status nutriscore terroirB2b } }
    }
  }
`;

export const GET_PRODUCT_BY_BARCODE = `
  query ProductByBarcode($barcode: String!) {
    productByBarcode(barcode: $barcode) {
      productId barcode name category priceCents status nutriscore stockQuantity
      allergens nutrition100g terroirB2b
    }
  }
`;

export async function graphqlRequest<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const headers = new Headers({ "Content-Type": "application/json", "X-Request-ID": createUuidV4() });
  const token = await getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${environment.gatewayUrl}${environment.graphqlPath}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(environment.timeoutMs),
  });
  const payload = await response.json() as { data?: T; errors?: { message: string }[] };
  if (!response.ok || payload.errors?.length) throw new Error(payload.errors?.[0]?.message || "Erreur GraphQL");
  return payload.data as T;
}
