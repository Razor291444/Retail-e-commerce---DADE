package com.remarket.auth.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;

import com.remarket.auth.api.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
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
        // HTTP/1.1 : le passage automatique en HTTP/2 fait perdre le corps du message au service SMS.
        JdkClientHttpRequestFactory http = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(2)).build());
        http.setReadTimeout(Duration.ofSeconds(12));
        this.restClient = builder.requestFactory(http).build();
        this.deliveryUrl = deliveryUrl;
        this.bearerToken = bearerToken;
    }

    @Override
    public void ensureAvailable() {
        if (deliveryUrl.isBlank()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "L'envoi de SMS n'est pas configuré.");
        }
    }

    @Override
    public boolean sendsRealSms() {
        try {
            Map<?, ?> health = restClient.get().uri(URI.create(deliveryUrl).resolve("/health")).retrieve().body(Map.class);
            return health == null || !Boolean.FALSE.equals(health.get("real_sms"));
        } catch (RestClientException exception) {
            return true;        // information d'affichage seulement : ne bloque jamais la connexion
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
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Le SMS n'a pas pu être envoyé. Réessayez dans un instant.", exception);
        }
    }
}
