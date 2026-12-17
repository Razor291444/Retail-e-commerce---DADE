package com.remarket.payment.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.remarket.payment.api.ApiException;
import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import com.remarket.payment.api.PaymentDtos.PaymentResponse;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.test.util.ReflectionTestUtils;

class PaymentSimulationTest {
    @Test
    void disabledSimulationNeverCreatesAPaidPayment() {
        RecordingJdbcTemplate jdbc = new RecordingJdbcTemplate();
        PaymentService service = new PaymentService(jdbc, new ObjectMapper());

        ApiException error = assertThrows(
                ApiException.class,
                () -> service.create(
                        new PaymentRequest(UUID.randomUUID(), 100L), "key-disabled", "request"));

        assertEquals(503, error.status().value());
        assertEquals(0, jdbc.queryCount);
    }

    @Test
    void explicitAcceptedAndRefusedOutcomesArePersistedByThePaymentService() {
        assertEquals("paid", createSimulation("accepted").payment().status());
        assertEquals("failed", createSimulation("refused").payment().status());
    }

    private PaymentService.PaymentResult createSimulation(String outcome) {
        PaymentService service = new PaymentService(new RecordingJdbcTemplate(), new ObjectMapper());
        ReflectionTestUtils.setField(service, "simulationEnabled", true);
        ReflectionTestUtils.setField(service, "activeProfiles", "test");
        return service.create(
                new PaymentRequest(UUID.randomUUID(), 100L, outcome, null),
                "key-" + outcome,
                "request");
    }

    private static final class RecordingJdbcTemplate extends JdbcTemplate {
        private int queryCount;
        private UUID paymentId;
        private UUID orderId;
        private long amount;
        private String status;
        private String failureReason;

        @Override
        public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
            queryCount++;
            if (sql.startsWith("INSERT INTO payments.payments")) {
                paymentId = (UUID) args[0];
                orderId = (UUID) args[1];
                amount = ((Number) args[3]).longValue();
                status = "pending";
                return List.of((T) response());
            }
            if (sql.startsWith("SELECT id, order_id, amount_cents")) {
                return List.of((T) response());
            }
            throw new AssertionError("Unexpected payment query");
        }

        @Override
        public int update(String sql, Object... args) {
            if (sql.startsWith("UPDATE payments.payments")) {
                status = (String) args[0];
                failureReason = (String) args[1];
            }
            return 1;
        }

        private PaymentResponse response() {
            return new PaymentResponse(
                    paymentId,
                    orderId,
                    amount,
                    "EUR",
                    status,
                    failureReason,
                    Instant.now(),
                    Instant.now());
        }
    }
}
