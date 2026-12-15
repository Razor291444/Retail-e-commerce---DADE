import { ApiError, requestJson } from "./httpClient";

type GraphqlError = {
  message: string;
  extensions?: { code?: string };
};

type GraphqlResponse<T> = {
  data?: T;
  errors?: GraphqlError[];
};

export async function graphqlRequest<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const response = await requestJson<GraphqlResponse<T>>("/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });

  if (response.errors?.length) {
    const error = response.errors[0];
    const code = error.extensions?.code;
    const status =
      code === "UNAUTHENTICATED" ? 401
      : code === "FORBIDDEN" ? 403
      : code === "NOT_FOUND" ? 404
      : code === "CONFLICT" ? 409
      : code === "VALIDATION_ERROR" ? 422
      : 400;
    throw new ApiError(error.message, status, code);
  }
  if (!response.data) {
    throw new ApiError("La réponse GraphQL ne contient aucune donnée.", 502);
  }
  return response.data;
}

export const graphqlClient = {
  request: graphqlRequest,
};

