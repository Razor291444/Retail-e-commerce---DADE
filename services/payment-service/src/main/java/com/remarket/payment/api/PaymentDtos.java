package com.remarket.payment.api;

import java.time.Instant;
import java.util.UUID;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.NotBlank;

public final class PaymentDtos {
    private PaymentDtos() {
    }

    public record PaymentRequest(
            @NotNull UUID order_id,
            @NotNull @Positive Long amount_cents,
            @NotBlank @Pattern(regexp = "EUR") String currency) {
    }

    public record PaymentResponse(
            UUID payment_id,
            UUID order_id,
            long amount_cents,
            String currency,
            String status,
            String failure_reason,
            Instant created_at,
            Instant updated_at) {
    }

    public record PaymentFailureResponse(
            UUID payment_id,
            UUID order_id,
            String status,
            String code,
            String failure_reason) {
    }

    public record ErrorResponse(String code, String error) {
    }
}
