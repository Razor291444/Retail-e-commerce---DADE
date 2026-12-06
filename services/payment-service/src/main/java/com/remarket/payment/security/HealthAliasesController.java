package com.remarket.payment.security;

import java.util.Map;

import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.springframework.boot.actuate.health.HealthComponent;
import org.springframework.boot.actuate.health.HealthEndpoint;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthAliasesController {
    private final PrometheusMeterRegistry registry;
    private final HealthEndpoint health;

    public HealthAliasesController(PrometheusMeterRegistry registry, HealthEndpoint health) {
        this.registry = registry;
        this.health = health;
    }

    @GetMapping("/health/live")
    public ResponseEntity<Map<String, String>> live() {
        return healthAlias("liveness");
    }

    @GetMapping("/health/ready")
    public ResponseEntity<Map<String, String>> ready() {
        return healthAlias("readiness");
    }

    @GetMapping(value = "/metrics", produces = "text/plain; version=0.0.4")
    public String metrics() {
        return registry.scrape();
    }

    private ResponseEntity<Map<String, String>> healthAlias(String group) {
        HealthComponent component = health.healthForPath(group);
        String status = component.getStatus().getCode();
        return ResponseEntity.status(status.equals("UP") ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("status", status));
    }
}
