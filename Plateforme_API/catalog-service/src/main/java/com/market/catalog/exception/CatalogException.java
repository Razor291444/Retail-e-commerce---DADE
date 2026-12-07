package com.market.catalog.exception;

/** Erreur métier du Catalogue : un message clair + un code du contrat. */
public class CatalogException extends RuntimeException {

    private final ErrorCode code;

    public CatalogException(ErrorCode code, String message) {
        super(message);
        this.code = code;
    }

    public ErrorCode getCode() {
        return code;
    }
}