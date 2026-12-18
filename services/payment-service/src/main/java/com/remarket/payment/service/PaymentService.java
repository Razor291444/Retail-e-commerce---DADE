package com.remarket.payment.service;

import java.util.Arrays;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.remarket.payment.api.ApiException;
import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import com.remarket.payment.api.PaymentDtos.PaymentResponse;
import org.springframework.http.HttpStatus;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PaymentService {
    private static final long MAX_AMOUNT_CENTS = 20_000;
    private static final String LIMIT_FAILURE = "AMOUNT_LIMIT_EXCEEDED_200_EUR";
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    @Value("${payment.simulation.enabled:false}")
    private boolean simulationEnabled;
    @Value("${spring.profiles.active:}")
    private String activeProfiles;

    public PaymentService(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public PaymentResult create(PaymentRequest request, String idempotencyKey, String correlationId) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Idempotency-Key is required");
        }
        if (idempotencyKey.length() > 200) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Idempotency-Key is too long");
        }
        String simulationOutcome = request.simulation_outcome();
        if (simulationOutcome != null) {
            if (!isSimulationEnabled()) {
                throw new ApiException(HttpStatus.FORBIDDEN, "Payment simulation is disabled");
            }
            if (!simulationOutcome.equals("accepted") && !simulationOutcome.equals("refused")) {
                throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "Invalid payment simulation outcome");
            }
        }
        if (!isSimulationEnabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "No payment provider is configured");
        }
        UUID paymentId = UUID.randomUUID();
        List<PaymentResponse> inserted = jdbc.query(
                "INSERT INTO payments.payments "
                        + "(id, order_id, idempotency_key, amount_cents, currency, status) "
                        + "VALUES (?, ?, ?, ?, 'EUR', 'pending') "
                        + "ON CONFLICT (idempotency_key) DO NOTHING "
                        + "RETURNING id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at",
                (result, row) -> toPayment(result),
                paymentId, request.order_id(), idempotencyKey, request.amount_cents());
        if (inserted.isEmpty()) {
            PaymentResponse existing = findByIdempotencyKey(idempotencyKey);
            return new PaymentResult(existing, false);
        }

        String status = simulationOutcome != null
                ? (simulationOutcome.equals("accepted") ? "paid" : "failed")
                : (request.amount_cents() <= MAX_AMOUNT_CENTS ? "paid" : "failed");
        String failureReason = status.equals("failed")
                ? (simulationOutcome != null && simulationOutcome.equals("refused")
                        ? "SIMULATION_REFUSED"
                        : LIMIT_FAILURE)
                : null;
        jdbc.update(
                "UPDATE payments.payments SET status = ?, failure_reason = ?, updated_at = now() WHERE id = ?",
                status, failureReason, paymentId);
        PaymentResponse payment = getById(paymentId);
        enqueue(status.equals("paid") ? "payment_succeeded" : "payment_failed",
                payment, request.user_id(), correlationId);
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
        return jdbc.query(
                "SELECT id, order_id, amount_cents, currency, status, failure_reason, created_at, updated_at "
                        + "FROM payments.payments WHERE order_id = ? ORDER BY created_at DESC",
                (result, row) -> toPayment(result), orderId);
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

    private void enqueue(String eventType, PaymentResponse payment, UUID userId, String correlationId) {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("payment_id", payment.id().toString());
        payload.put("order_id", payment.order_id().toString());
        payload.put("amount_cents", payment.amount_cents());
        payload.put("currency", payment.currency());
        payload.put("status", payment.status());
        if (payment.failure_reason() != null) {
            payload.put("failure_reason", payment.failure_reason());
        }
        if (userId != null) {       // permet à Spark d'adresser l'alerte au bon client
            payload.put("user_id", userId.toString());
        }

        Map<String, Object> event = Map.of(
                "event_id", UUID.randomUUID().toString(),
                "event_type", eventType,
                "event_version", 1,
                "source", "payment-service",
                "occurred_at", Instant.now().truncatedTo(ChronoUnit.MILLIS).toString(),
                "correlation_id", correlationId,
                "payload", payload);
        try {
            jdbc.update(
                    "INSERT INTO payments.outbox (id, event_type, aggregate_id, payload) "
                            + "VALUES (?, ?, ?, CAST(? AS jsonb))",
                    UUID.fromString((String) event.get("event_id")),
                    eventType,
                    payment.order_id().toString(),
                    objectMapper.writeValueAsString(event));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to serialize payment event", exception);
        }
    }

    private boolean isSimulationEnabled() {
        return simulationEnabled && Arrays.stream(activeProfiles.split(","))
                .map(String::trim)
                .anyMatch(profile -> profile.equals("dev") || profile.equals("test"));
    }

    public record PaymentResult(PaymentResponse payment, boolean created) {
    }
}
