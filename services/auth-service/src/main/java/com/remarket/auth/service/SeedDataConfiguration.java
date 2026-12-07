package com.remarket.auth.service;

import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@Configuration
public class SeedDataConfiguration {
    @Bean
    ApplicationRunner seedServiceAccount(
            JdbcTemplate jdbc,
            PasswordEncoder passwordEncoder,
            @Value("${security.seed.enabled:false}") boolean enabled,
            @Value("${security.seed.service-email:}") String email,
            @Value("${security.seed.service-password:}") String password,
            @Value("${security.seed.admin-email:}") String adminEmail,
            @Value("${security.seed.admin-password:}") String adminPassword,
            @Value("${security.seed.customer-email:}") String customerEmail,
            @Value("${security.seed.customer-password:}") String customerPassword) {
        return arguments -> {
            if (!enabled) {
                return;
            }
            if (email.isBlank() || password.isBlank()
                    || adminEmail.isBlank() || adminPassword.isBlank()) {
                throw new IllegalStateException(
                        "Seed admin and service-account email/password settings are required when seeding is enabled");
            }
            seedUser(jdbc, passwordEncoder, adminEmail, adminPassword, "admin");
            seedUser(jdbc, passwordEncoder, email, password, "service_account");
            if (customerEmail.isBlank() != customerPassword.isBlank()) {
                throw new IllegalStateException(
                        "Both customer seed email and password must be configured together");
            }
            if (!customerEmail.isBlank()) {
                seedUser(jdbc, passwordEncoder, customerEmail, customerPassword, "customer");
            }
        };
    }

    private void seedUser(
            JdbcTemplate jdbc,
            PasswordEncoder passwordEncoder,
            String email,
            String password,
            String role) {
        String normalizedEmail = email.toLowerCase(java.util.Locale.ROOT);
        java.util.List<UUID> users = jdbc.queryForList(
                "SELECT id FROM auth.users WHERE email = ?", UUID.class, normalizedEmail);
        UUID userId;
        if (users.isEmpty()) {
            userId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO auth.users (id, email, password_hash) VALUES (?, ?, ?)",
                    userId, normalizedEmail, passwordEncoder.encode(password));
        } else {
            userId = users.getFirst();
        }
        jdbc.update(
                "INSERT INTO auth.user_roles (user_id, role_id) "
                        + "SELECT ?, id FROM auth.roles WHERE name = ? "
                        + "ON CONFLICT DO NOTHING",
                userId, role);
    }

}
