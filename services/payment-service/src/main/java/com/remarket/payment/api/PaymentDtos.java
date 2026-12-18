package com.remarket.payment.api;

import java.time.Instant;
import java.util.UUID;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

public final class PaymentDtos {
    private PaymentDtos() {
    }

    public record PaymentRequest(
            @NotNull UUID order_id,
            @NotNull @Positive Long amount_cents,
            String simulation_outcome,
            UUID user_id) {
        public PaymentRequest(UUID orderId, Long amountCents) {
            this(orderId, amountCents, null, null);
        }
    }

    public record PaymentResponse(
            UUID id,
            UUID order_id,
            long amount_cents,
            String currency,
            String status,
            String failure_reason,
            Instant created_at,
            Instant updated_at) {
    }
}
