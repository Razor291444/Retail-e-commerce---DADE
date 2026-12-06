package com.remarket.auth.service;

import java.util.Map;

import com.remarket.auth.api.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClient;

@Component
public class HttpOtpSender implements OtpSender {
    private final RestClient restClient;
    private final String deliveryUrl;
    private final String bearerToken;

    public HttpOtpSender(
            RestClient.Builder builder,
            @Value("${security.otp.delivery-url:}") String deliveryUrl,
            @Value("${security.otp.delivery-bearer-token:}") String bearerToken) {
        this.restClient = builder.build();
        this.deliveryUrl = deliveryUrl;
        this.bearerToken = bearerToken;
    }

    @Override
    public void ensureAvailable() {
        if (deliveryUrl.isBlank()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "OTP delivery is not configured");
        }
    }

    @Override
    public void send(String phoneNumber, String code) {
        ensureAvailable();
        RestClient.RequestBodySpec request = restClient.post()
                .uri(deliveryUrl)
                .body(Map.of("phone_number", phoneNumber, "code", code));
        if (!bearerToken.isBlank()) {
            request.header(HttpHeaders.AUTHORIZATION, "Bearer " + bearerToken);
        }
        try {
            request.retrieve().toBodilessEntity();
        } catch (RestClientException exception) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "OTP delivery failed", exception);
        }
    }
}
