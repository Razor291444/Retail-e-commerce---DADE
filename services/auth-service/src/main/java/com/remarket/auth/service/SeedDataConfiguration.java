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
    ApplicationRunner seedUsers(
            JdbcTemplate jdbc,
            PasswordEncoder passwordEncoder,
            @Value("${security.seed.enabled:false}") boolean enabled,
            @Value("${security.seed.service-email:}") String email,
            @Value("${security.seed.service-password:}") String password,
            @Value("${security.seed.admin-email:}") String adminEmail,
            @Value("${security.seed.admin-password:}") String adminPassword,
            @Value("${security.seed.customer-email:}") String customerEmail,
            @Value("${security.seed.customer-password:}") String customerPassword,
            @Value("${security.seed.catalog-manager-email:}") String catalogManagerEmail,
            @Value("${security.seed.catalog-manager-password:}") String catalogManagerPassword,
            @Value("${security.seed.analyst-email:}") String analystEmail,
            @Value("${security.seed.analyst-password:}") String analystPassword,
            @Value("${security.seed.logistics-email:}") String logisticsEmail,
            @Value("${security.seed.logistics-password:}") String logisticsPassword,
            @Value("${security.seed.phones:}") String phones) {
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
            seedOptionalUser(jdbc, passwordEncoder, customerEmail, customerPassword, "customer");
            seedOptionalUser(
                    jdbc, passwordEncoder, catalogManagerEmail, catalogManagerPassword, "catalog_manager");
            seedOptionalUser(jdbc, passwordEncoder, analystEmail, analystPassword, "analyst");
            seedOptionalUser(jdbc, passwordEncoder, logisticsEmail, logisticsPassword, "logistics");
            seedPhones(jdbc, phones);
        };
    }

    /** "email=numéro,email=numéro". Un numéro déjà choisi par l'administrateur n'est jamais remplacé. */
    private void seedPhones(JdbcTemplate jdbc, String phones) {
        for (String pair : phones.split(",")) {
            String[] parts = pair.trim().split("=", 2);
            if (parts.length == 2) {
                jdbc.update("UPDATE auth.users SET phone_number = ? WHERE email = ? AND phone_number IS NULL "
                                + "AND NOT EXISTS (SELECT 1 FROM auth.users WHERE phone_number = ?)",
                        parts[1], parts[0], parts[1]);
            }
        }
    }

    private void seedOptionalUser(
            JdbcTemplate jdbc,
            PasswordEncoder passwordEncoder,
            String email,
            String password,
            String role) {
        if (email.isBlank() != password.isBlank()) {
            throw new IllegalStateException(
                    "Both seed email and password must be configured for role " + role);
        }
        if (!email.isBlank()) {
            seedUser(jdbc, passwordEncoder, email, password, role);
        }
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
