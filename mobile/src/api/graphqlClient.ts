import { environment } from "../config/environment";
import { apiRequest } from "./httpClient";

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
  const graphqlSuffix = "/graphql";
  const basePath = environment.graphqlPath.endsWith(graphqlSuffix)
    ? environment.graphqlPath.slice(0, -graphqlSuffix.length)
    : environment.restBasePath;
  const payload = await apiRequest<{ data?: T; errors?: { message: string }[] }>("/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  }, undefined, basePath);
  if (payload.errors?.length) throw new Error(payload.errors[0].message || "Erreur GraphQL");
  return payload.data as T;
}
