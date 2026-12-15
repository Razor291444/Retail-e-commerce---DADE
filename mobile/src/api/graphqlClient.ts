import { environment } from "../config/environment";
import { apiRequest } from "./httpClient";

export async function graphqlRequest<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const graphqlPath = environment.graphqlPath.replace(
    /^\/v1(?=\/graphql(?:$|\/))/,
    "",
  );
  const payload = await apiRequest<{
    data?: T;
    errors?: { message: string; extensions?: { code?: string } }[];
  }>(graphqlPath, {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  }, undefined, "");
  if (payload.errors?.length) {
    const error = payload.errors[0];
    const code = error.extensions?.code;
    const status =
      code === "UNAUTHENTICATED" ? 401
      : code === "FORBIDDEN" ? 403
      : code === "NOT_FOUND" ? 404
      : code === "CONFLICT" ? 409
      : code === "VALIDATION_ERROR" ? 422
      : 400;
    throw Object.assign(new Error(error.message || "Erreur GraphQL"), { status, code });
  }
  return payload.data as T;
}
