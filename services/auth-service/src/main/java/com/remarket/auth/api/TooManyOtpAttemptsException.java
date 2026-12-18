package com.remarket.auth.api;

import org.springframework.http.HttpStatus;

public class TooManyOtpAttemptsException extends ApiException {
    public TooManyOtpAttemptsException() {
        super(HttpStatus.TOO_MANY_REQUESTS, "Trop d'essais. Demandez un nouveau code.");
    }
}
