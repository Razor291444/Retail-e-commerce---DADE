package com.market.catalog.exception;

import graphql.GraphQLError;
import graphql.GraphqlErrorBuilder;
import graphql.schema.DataFetchingEnvironment;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.graphql.data.method.annotation.GraphQlExceptionHandler;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.ControllerAdvice;

/**
 * Transforme les exceptions Java en erreurs GraphQL au format du contrat :
 * { "message": "...", "extensions": { "code": "NOT_FOUND" } }
 */
@ControllerAdvice
public class GraphQlExceptionHandlers {

    private static final Logger log = LoggerFactory.getLogger(GraphQlExceptionHandlers.class);

    @GraphQlExceptionHandler
    public GraphQLError handleCatalog(CatalogException ex, DataFetchingEnvironment env) {
        return error(env, ex.getCode(), ex.getMessage());
    }

    /** MongoDB refuse un doublon (index unique sur barcode ou product_id). */
    @GraphQlExceptionHandler
    public GraphQLError handleDuplicate(DuplicateKeyException ex, DataFetchingEnvironment env) {
        return error(env, ErrorCode.CONFLICT, "Ce code-barres est déjà utilisé par un autre produit");
    }

    /** Rôle insuffisant (@PreAuthorize) : refusé et tracé avec l'utilisateur et l'action. */
    @GraphQlExceptionHandler
    public GraphQLError handleForbidden(AccessDeniedException ex, DataFetchingEnvironment env) {
        var user = SecurityContextHolder.getContext().getAuthentication();
        log.warn("access_denied user={} action={}", user == null ? "anonyme" : user.getName(), env.getField().getName());
        return error(env, ErrorCode.FORBIDDEN, "Votre rôle ne permet pas cette action.");
    }

    private GraphQLError error(DataFetchingEnvironment env, ErrorCode code, String message) {
        return GraphqlErrorBuilder.newError(env)     // ajoute le chemin et la position dans la requête
                .message(message)
                .extensions(Map.of("code", code.name()))
                .build();
    }
}