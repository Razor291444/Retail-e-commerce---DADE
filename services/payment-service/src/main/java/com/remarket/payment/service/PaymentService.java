package com.remarket.payment.service;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.remarket.payment.api.ApiException;
import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import com.remarket.payment.api.PaymentDtos.PaymentResponse;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PaymentService {
    private static final long MAX_AMOUNT_CENTS = 20_000;
    private static final String LIMIT_FAILURE = "AMOUNT_LIMIT_EXCEEDED_200_EUR";
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public PaymentService(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public PaymentResult create(PaymentRequest request, String idempotencyKey, String correlationId) {
        if (!isUuidV4(idempotencyKey)) {
            throw new ApiException(
                    HttpStatus.BAD_REQUEST, "INVALID_IDEMPOTENCY_KEY",
                    "Idempotency-Key must be a UUIDv4");
        }
        if (!"EUR".equals(request.currency())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_CURRENCY", "Currency must be EUR");
        }
        UUID paymentId = UUID.randomUUID();
        List<PaymentResponse> inserted = jdbc.query(
                "INSERT INTO payments.payments "
                        + "(id, order_id, idempotency_key, amount_cents, currency, status) "
                        + "VALUES (?, ?, ?, ?, ?, 'pending') "
                        + "ON CONFLICT (idempotency_key) DO NOTHING "
                        + "RETURNING id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at",
                (result, row) -> toPayment(result),
                paymentId, request.order_id(), idempotencyKey, request.amount_cents(), request.currency());
        if (inserted.isEmpty()) {
            PaymentResponse existing = findByIdempotencyKey(idempotencyKey);
            if (!existing.order_id().equals(request.order_id())
                    || existing.amount_cents() != request.amount_cents()
                    || !existing.currency().equals(request.currency())) {
                throw new ApiException(
                        HttpStatus.CONFLICT,
                        "IDEMPOTENCY_CONFLICT",
                        "Idempotency-Key was already used with a different payment request");
            }
            return new PaymentResult(existing, false);
        }

        String status = request.amount_cents() <= MAX_AMOUNT_CENTS ? "paid" : "failed";
        String failureReason = status.equals("failed") ? LIMIT_FAILURE : null;
        jdbc.update(
                "UPDATE payments.payments SET status = ?, failure_reason = ?, updated_at = now() WHERE id = ?",
                status, failureReason, paymentId);
        PaymentResponse payment = getById(paymentId);
        enqueue(status.equals("paid") ? "payment_succeeded" : "payment_failed",
                payment, correlationId);
        return new PaymentResult(payment, true);
    }

    public PaymentResponse getById(UUID id) {
        List<PaymentResponse> rows = jdbc.query(
                "SELECT id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at "
                        + "FROM payments.payments WHERE id = ?",
                (result, row) -> toPayment(result), id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payment not found");
        }
        return rows.getFirst();
    }

    public List<PaymentResponse> getByOrder(UUID orderId) {
        List<PaymentResponse> payments = jdbc.query(
                "SELECT id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at "
                        + "FROM payments.payments WHERE order_id = ? ORDER BY created_at DESC",
                (result, row) -> toPayment(result), orderId);
        if (payments.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payment not found for order");
        }
        return payments;
    }

    private PaymentResponse findByIdempotencyKey(String key) {
        List<PaymentResponse> rows = jdbc.query(
                "SELECT id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at "
                        + "FROM payments.payments WHERE idempotency_key = ?",
                (result, row) -> toPayment(result), key);
        if (rows.isEmpty()) {
            throw new IllegalStateException("Idempotency conflict without an existing payment");
        }
        return rows.getFirst();
    }

    private PaymentResponse toPayment(java.sql.ResultSet result) throws java.sql.SQLException {
        return new PaymentResponse(
                result.getObject("id", UUID.class),
                result.getObject("order_id", UUID.class),
                result.getLong("amount_cents"),
                result.getString("currency"),
                result.getString("status"),
                result.getString("failure_reason"),
                result.getTimestamp("created_at").toInstant(),
                result.getTimestamp("updated_at").toInstant());
    }

    private void enqueue(String eventType, PaymentResponse payment, String correlationId) {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("payment_id", payment.payment_id().toString());
        payload.put("order_id", payment.order_id().toString());
        payload.put("amount_cents", payment.amount_cents());
        payload.put("currency", payment.currency());
        payload.put("status", payment.status());
        if (payment.failure_reason() != null) {
            payload.put("failure_reason", payment.failure_reason());
        }
        Map<String, Object> event = Map.of(
                "event_id", UUID.randomUUID().toString(),
                "event_type", eventType,
                "event_version", "v1",
                "occurred_at", Instant.now().toString(),
                "correlation_id", correlationId,
                "payload", payload);
        try {
            jdbc.update(
                    "INSERT INTO payments.outbox (id, event_type, aggregate_id, payload) "
                            + "VALUES (?, ?, ?, CAST(? AS jsonb))",
                    UUID.fromString((String) event.get("event_id")),
                    eventType,
                    payment.payment_id().toString(),
                    objectMapper.writeValueAsString(event));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to serialize payment event", exception);
        }
    }

    private boolean isUuidV4(String value) {
        if (value == null) {
            return false;
        }
        try {
            UUID uuid = UUID.fromString(value);
            return uuid.version() == 4 && uuid.toString().equalsIgnoreCase(value);
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    public record PaymentResult(PaymentResponse payment, boolean created) {
    }
}
