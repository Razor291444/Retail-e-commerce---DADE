package com.market.catalog.exception;

import graphql.GraphQLError;
import graphql.GraphqlErrorBuilder;
import graphql.schema.DataFetchingEnvironment;
import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.graphql.data.method.annotation.GraphQlExceptionHandler;
import org.springframework.web.bind.annotation.ControllerAdvice;

/**
 * Transforme les exceptions Java en erreurs GraphQL au format du contrat :
 * { "message": "...", "extensions": { "code": "NOT_FOUND" } }
 */
@ControllerAdvice
public class GraphQlExceptionHandlers {

    @GraphQlExceptionHandler
    public GraphQLError handleCatalog(CatalogException ex, DataFetchingEnvironment env) {
        return error(env, ex.getCode(), ex.getMessage());
    }

    /** MongoDB refuse un doublon (index unique sur barcode ou product_id). */
    @GraphQlExceptionHandler
    public GraphQLError handleDuplicate(DuplicateKeyException ex, DataFetchingEnvironment env) {
        return error(env, ErrorCode.CONFLICT, "Ce code-barres est déjà utilisé par un autre produit");
    }

    private GraphQLError error(DataFetchingEnvironment env, ErrorCode code, String message) {
        return GraphqlErrorBuilder.newError(env)     // ajoute le chemin et la position dans la requête
                .message(message)
                .extensions(Map.of("code", code.name()))
                .build();
    }
}