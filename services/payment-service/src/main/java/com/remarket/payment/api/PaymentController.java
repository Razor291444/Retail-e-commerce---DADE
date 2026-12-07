package com.remarket.payment.api;

import java.util.List;
import java.util.UUID;

import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import com.remarket.payment.api.PaymentDtos.PaymentFailureResponse;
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
    public ResponseEntity<?> create(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestHeader(value = RequestIdFilter.HEADER, required = false) String requestIdHeader,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId,
            @Valid @RequestBody PaymentRequest request) {
        if (!isUuidV4(requestIdHeader)) {
            throw new ApiException(
                    HttpStatus.BAD_REQUEST, "INVALID_REQUEST_ID",
                    "X-Request-ID must be a UUIDv4");
        }
        PaymentResult result = payments.create(request, idempotencyKey, requestId);
        if (result.payment().status().equals("failed")) {
            PaymentResponse payment = result.payment();
            return ResponseEntity.unprocessableEntity().body(new PaymentFailureResponse(
                    payment.payment_id(),
                    payment.order_id(),
                    payment.status(),
                    "PAYMENT_REFUSED",
                    payment.failure_reason()));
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
}
