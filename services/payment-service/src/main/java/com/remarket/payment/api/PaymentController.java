package com.remarket.payment.api;

import java.util.List;
import java.util.UUID;

import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import com.remarket.payment.api.PaymentDtos.PaymentResponse;
import com.remarket.payment.security.RequestIdFilter;
import com.remarket.payment.service.PaymentService;
import com.remarket.payment.service.PaymentService.PaymentResult;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/payments")
public class PaymentController {
    private final PaymentService payments;

    public PaymentController(PaymentService payments) {
        this.payments = payments;
    }

    @PostMapping
    public ResponseEntity<PaymentResponse> create(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId,
            @Valid @RequestBody PaymentRequest request) {
        PaymentResult result = payments.create(request, idempotencyKey, requestId);
        if (result.payment().status().equals("failed")) {
            return ResponseEntity.unprocessableEntity().body(result.payment());
        }
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(result.payment());
    }

    @GetMapping("/{id}")
    public PaymentResponse getById(@PathVariable UUID id) {
        return payments.getById(id);
    }

    @GetMapping("/order/{orderId}")
    public List<PaymentResponse> getByOrder(@PathVariable UUID orderId) {
        return payments.getByOrder(orderId);
    }
}
