package com.remarket.payment.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.UUID;

import com.remarket.payment.api.PaymentDtos.PaymentResponse;
import com.remarket.payment.service.PaymentService;
import com.remarket.payment.service.PaymentService.PaymentResult;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(PaymentController.class)
@Import(com.remarket.payment.security.SecurityConfiguration.class)
class PaymentControllerTest {
    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private PaymentService paymentService;

    @MockBean
    private JwtDecoder jwtDecoder;

    @Test
    void acceptsPaymentOnlyForServiceAccountAndReturnsCreatedForPaidResult() throws Exception {
        UUID paymentId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        String idempotencyKey = UUID.randomUUID().toString();
        PaymentResponse payment = new PaymentResponse(
                paymentId, orderId, 20_000, "EUR", "paid", null,
                Instant.now(), Instant.now());
        when(paymentService.create(any(), eq(idempotencyKey), any()))
                .thenReturn(new PaymentResult(payment, true));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("Idempotency-Key", idempotencyKey)
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + orderId
                                + "\",\"amount_cents\":20000,\"currency\":\"EUR\"}"))
                .andExpect(status().isCreated());

        verify(paymentService).create(any(), eq(idempotencyKey), any());
    }

    @Test
    void deniesCustomerRoleBeforePaymentProcessing() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_CUSTOMER")))
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":1,\"currency\":\"EUR\"}"))
                .andExpect(status().isForbidden());

        verify(paymentService, never()).create(any(), any(), any());
    }

    @Test
    void requiresAuthenticationForPaymentCreation() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":1,\"currency\":\"EUR\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void rejectsNonPositiveAmountBeforeBusinessProcessing() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_ADMIN")))
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":0,\"currency\":\"EUR\"}"))
                .andExpect(status().isBadRequest());

        verify(paymentService, never()).create(any(), any(), any());
    }

    @Test
    void returnsUnprocessableEntityForFailedPayment() throws Exception {
        UUID orderId = UUID.randomUUID();
        String idempotencyKey = UUID.randomUUID().toString();
        PaymentResponse payment = new PaymentResponse(
                UUID.randomUUID(), orderId, 20_001, "EUR", "failed",
                "AMOUNT_LIMIT_EXCEEDED_200_EUR", Instant.now(), Instant.now());
        when(paymentService.create(any(), eq(idempotencyKey), any()))
                .thenReturn(new PaymentResult(payment, true));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_ADMIN")))
                        .header("Idempotency-Key", idempotencyKey)
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + orderId
                                + "\",\"amount_cents\":20001,\"currency\":\"EUR\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.payment_id").value(payment.payment_id().toString()))
                .andExpect(jsonPath("$.code").value("PAYMENT_REFUSED"))
                .andExpect(jsonPath("$.failure_reason").value("AMOUNT_LIMIT_EXCEEDED_200_EUR"));
    }

    @Test
    void rejectsMissingIdempotencyKey() throws Exception {
        when(paymentService.create(any(), eq(null), any()))
                .thenThrow(new ApiException(HttpStatus.BAD_REQUEST, "INVALID_IDEMPOTENCY_KEY",
                        "Idempotency-Key must be a UUIDv4"));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":1,\"currency\":\"EUR\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_IDEMPOTENCY_KEY"));
    }

    @Test
    void returnsConflictForIdempotencyKeyReuseWithDifferentPayload() throws Exception {
        String key = UUID.randomUUID().toString();
        when(paymentService.create(any(), eq(key), any()))
                .thenThrow(new ApiException(
                        HttpStatus.CONFLICT,
                        "IDEMPOTENCY_CONFLICT",
                        "Idempotency-Key was already used with a different payment request"));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("Idempotency-Key", key)
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":1,\"currency\":\"EUR\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
    }

    @Test
    void returnsServiceUnavailableWhenPaymentStorageFails() throws Exception {
        when(paymentService.create(any(), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("database unavailable"));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .header("X-Request-ID", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":100,\"currency\":\"EUR\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("SERVICE_UNAVAILABLE"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON));
    }

    @Test
    void requiresUuidV4RequestId() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .header("X-Request-ID", "not-a-uuid")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID()
                                + "\",\"amount_cents\":100,\"currency\":\"EUR\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST_ID"));
    }
}
