package com.remarket.payment.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
        PaymentResponse payment = new PaymentResponse(
                paymentId, orderId, 20_000, "EUR", "paid", null,
                Instant.now(), Instant.now());
        when(paymentService.create(any(), eq("key-1"), any()))
                .thenReturn(new PaymentResult(payment, true));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .header("Idempotency-Key", "key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + orderId + "\",\"amount_cents\":20000}"))
                .andExpect(status().isCreated());

        verify(paymentService).create(any(), eq("key-1"), any());
    }

    @Test
    void deniesCustomerRoleBeforePaymentProcessing() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_CUSTOMER")))
                        .header("Idempotency-Key", "key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID() + "\",\"amount_cents\":1}"))
                .andExpect(status().isForbidden());

        verify(paymentService, never()).create(any(), any(), any());
    }

    @Test
    void requiresAuthenticationForPaymentCreation() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .header("Idempotency-Key", "key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID() + "\",\"amount_cents\":1}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void rejectsNonPositiveAmountBeforeBusinessProcessing() throws Exception {
        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_ADMIN")))
                        .header("Idempotency-Key", "key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID() + "\",\"amount_cents\":0}"))
                .andExpect(status().isUnprocessableEntity());

        verify(paymentService, never()).create(any(), any(), any());
    }

    @Test
    void returnsUnprocessableEntityForFailedPayment() throws Exception {
        UUID orderId = UUID.randomUUID();
        PaymentResponse payment = new PaymentResponse(
                UUID.randomUUID(), orderId, 20_001, "EUR", "failed",
                "AMOUNT_LIMIT_EXCEEDED_200_EUR", Instant.now(), Instant.now());
        when(paymentService.create(any(), eq("key-failed"), any()))
                .thenReturn(new PaymentResult(payment, true));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_ADMIN")))
                        .header("Idempotency-Key", "key-failed")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + orderId + "\",\"amount_cents\":20001}"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void rejectsMissingIdempotencyKey() throws Exception {
        when(paymentService.create(any(), eq(null), any()))
                .thenThrow(new ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "Idempotency-Key is required"));

        mockMvc.perform(post("/v1/payments")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_SERVICE_ACCOUNT")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"order_id\":\"" + UUID.randomUUID() + "\",\"amount_cents\":1}"))
                .andExpect(status().isBadRequest());
    }
}
