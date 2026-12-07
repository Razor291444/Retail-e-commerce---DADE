package com.remarket.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.remarket.auth.AuthApplication;
import com.remarket.auth.api.ApiException;
import com.remarket.auth.api.TooManyOtpAttemptsException;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import com.networknt.schema.ValidationMessage;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.containers.PostgreSQLContainer;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(classes = AuthApplication.class)
@AutoConfigureObservability
@ActiveProfiles("test")
class AuthOutboxIntegrationTest {
    private static final String TOPIC = "auth-events-test";

    @Container
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16")
            .withInitScript("test-schemas.sql");

    @Container
    static final KafkaContainer kafka = new KafkaContainer(
            DockerImageName.parse("apache/kafka-native:3.8.0"));

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "auth_svc");
        registry.add("spring.datasource.password", () -> "test-auth-password");
        registry.add("spring.flyway.create-schemas", () -> true);
        registry.add("KAFKA_BOOTSTRAP_SERVERS", kafka::getBootstrapServers);
        registry.add("outbox.topic", () -> TOPIC);
        registry.add("outbox.poll-interval-ms", () -> 60_000);
    }

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private AuthService authService;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private OutboxPublisher publisher;

    @MockBean
    private OtpSender otpSender;

    @BeforeEach
    void clearDatabase() {
        jdbc.update("DELETE FROM auth.outbox");
        jdbc.update("DELETE FROM auth.api_audit_logs");
        jdbc.update("DELETE FROM auth.otp_codes");
        jdbc.update("DELETE FROM auth.refresh_tokens");
        jdbc.update("DELETE FROM auth.user_roles");
        jdbc.update("DELETE FROM auth.users");
    }

    @Test
    void persistsLoginAuditAndPublishesOnlySanitizedEvents() throws Exception {
        UUID userId = UUID.randomUUID();
        String email = "service@example.test";
        String password = "never-log-this-password";
        Logger logger = (Logger) LoggerFactory.getLogger(AuthService.class);
        ListAppender<ILoggingEvent> capturedLogs = new ListAppender<>();
        capturedLogs.start();
        logger.addAppender(capturedLogs);
        jdbc.update("INSERT INTO auth.users (id, email, password_hash) VALUES (?, ?, ?)",
                userId, email, passwordEncoder.encode(password));
        jdbc.update("INSERT INTO auth.user_roles (user_id, role_id) "
                        + "SELECT ?, id FROM auth.roles WHERE name = 'service_account'",
                userId);

        AuthService.LoginResult success = authService.login(email, password, UUID.randomUUID().toString());
        AuthService.LoginResult failure = authService.login(
                "unknown@example.test", password, UUID.randomUUID().toString());
        String refreshToken = success.tokens().refresh_token();
        logger.detachAppender(capturedLogs);
        String emittedLogs = capturedLogs.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));

        assertTrue(success.authenticated());
        assertFalse(failure.authenticated());
        assertFalse(emittedLogs.contains(password));
        assertFalse(emittedLogs.contains(refreshToken));
        assertFalse(emittedLogs.contains(email));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM auth.api_audit_logs", Integer.class));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM auth.outbox", Integer.class));

        try (KafkaConsumer<String, String> consumer = new KafkaConsumer<>(consumerProperties())) {
            consumer.subscribe(List.of(TOPIC));
            consumer.poll(Duration.ofSeconds(1));
            publisher.publishPending();
            List<String> values = new ArrayList<>();
            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (values.size() < 2 && System.nanoTime() < deadline) {
                consumer.poll(Duration.ofMillis(250)).forEach(record -> values.add(record.value()));
            }
            assertEquals(2, values.size());
            assertEventsConform(values);
            assertTrue(values.stream().anyMatch(value -> value.contains("user_authenticated")));
            assertTrue(values.stream().anyMatch(value -> value.contains("authentication_failed")));
            assertTrue(values.stream().noneMatch(value -> value.contains(password)));
            assertTrue(values.stream().noneMatch(value -> value.contains(email)));
        }

        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('auth_svc', 'payments', 'USAGE')", Boolean.class));
        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('auth_svc', 'orders', 'USAGE')", Boolean.class));
        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('auth_svc', 'inventory', 'USAGE')", Boolean.class));
    }

    @Test
    void publishesEveryAuthenticationEventTypeMatchingTheV1Schema() throws Exception {
        String email = "events@example.test";
        String phone = "+33123456789";
        addUser(email, phone, "customer");
        String loginCorrelation = UUID.randomUUID().toString();
        String failureCorrelation = UUID.randomUUID().toString();
        String otpCorrelation = UUID.randomUUID().toString();
        String refreshCorrelation = UUID.randomUUID().toString();

        AuthService.LoginResult login = authService.login(
                email, "login-password", loginCorrelation);
        authService.login("unknown-events@example.test", "some-password", failureCorrelation);
        authService.requestOtp(phone, otpCorrelation);
        authService.refresh(login.tokens().refresh_token(), refreshCorrelation);

        Set<String> correlations = Set.of(
                loginCorrelation, failureCorrelation, otpCorrelation, refreshCorrelation);
        try (KafkaConsumer<String, String> consumer = new KafkaConsumer<>(consumerProperties())) {
            consumer.subscribe(List.of(TOPIC));
            consumer.poll(Duration.ofSeconds(1));
            publisher.publishPending();
            List<String> values = new ArrayList<>();
            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (values.size() < correlations.size() && System.nanoTime() < deadline) {
                consumer.poll(Duration.ofMillis(250)).forEach(record -> {
                    try {
                        JsonNode event = objectMapper.readTree(record.value());
                        if (correlations.contains(event.path("correlation_id").asText())) {
                            values.add(record.value());
                        }
                    } catch (Exception exception) {
                        throw new IllegalStateException("Unable to read authentication event", exception);
                    }
                });
            }
            assertEquals(4, values.size());
            assertEventsConform(values);
            Set<String> eventTypes = new java.util.HashSet<>();
            for (String value : values) {
                eventTypes.add(objectMapper.readTree(value).path("event_type").asText());
            }
            assertEquals(Set.of(
                    "user_authenticated",
                    "authentication_failed",
                    "otp_requested",
                    "token_refreshed"), eventTypes);
        }
        assertEquals(4, jdbc.queryForObject("SELECT count(*) FROM auth.outbox", Integer.class));
    }

    @Test
    void rotatesRefreshTokensAndRejectsTheRevokedToken() {
        UUID userId = addUser("rotation@example.test", null, "service_account");
        AuthService.LoginResult login = authService.login(
                "rotation@example.test", "login-password", UUID.randomUUID().toString());

        var rotated = authService.refresh(
                login.tokens().refresh_token(), UUID.randomUUID().toString());

        assertTrue(authService.login("rotation@example.test", "login-password", UUID.randomUUID().toString())
                .authenticated());
        assertFalse(rotated.refresh_token().equals(login.tokens().refresh_token()));
        assertThrows(ApiException.class, () -> authService.refresh(
                login.tokens().refresh_token(), UUID.randomUUID().toString()));
        assertEquals(1, jdbc.queryForObject(
                "SELECT count(*) FROM auth.refresh_tokens WHERE revoked = TRUE", Integer.class));
    }

    @Test
    void verifiesOtpAndBlocksAfterThreeIncorrectAttempts() {
        AtomicReference<String> sentCode = new AtomicReference<>();
        doAnswer(invocation -> {
            sentCode.set(invocation.getArgument(1));
            return null;
        }).when(otpSender).send(anyString(), anyString());
        addUser("otp@example.test", "+33123456789", "customer");

        authService.requestOtp("+33123456789", UUID.randomUUID().toString());
        assertFalse(jdbc.queryForObject(
                "SELECT code_hash = ? FROM auth.otp_codes", Boolean.class, sentCode.get()));
        assertTrue(authService.verifyOtp(
                "+33123456789", sentCode.get(), UUID.randomUUID().toString()).authenticated());
        assertTrue(jdbc.queryForObject(
                "SELECT used FROM auth.otp_codes WHERE phone_number = '+33123456789'", Boolean.class));

        Logger logger = (Logger) LoggerFactory.getLogger(AuthService.class);
        ListAppender<ILoggingEvent> capturedLogs = new ListAppender<>();
        capturedLogs.start();
        logger.addAppender(capturedLogs);
        authService.requestOtp("+33123456789", UUID.randomUUID().toString());
        String expiredCode = sentCode.get();
        jdbc.update("UPDATE auth.otp_codes SET expires_at = now() - interval '1 second' "
                + "WHERE phone_number = '+33123456789' AND used = FALSE");
        assertFalse(authService.verifyOtp(
                "+33123456789", expiredCode, UUID.randomUUID().toString()).authenticated());
        assertTrue(jdbc.queryForObject(
                "SELECT used FROM auth.otp_codes WHERE phone_number = '+33123456789' "
                        + "ORDER BY created_at DESC LIMIT 1", Boolean.class));

        authService.requestOtp("+33123456789", UUID.randomUUID().toString());
        String wrongCode = String.format("%06d", (Integer.parseInt(sentCode.get()) + 1) % 1_000_000);
        for (int attempt = 1; attempt < 3; attempt++) {
            assertFalse(authService.verifyOtp(
                    "+33123456789", wrongCode, UUID.randomUUID().toString()).authenticated());
        }
        assertThrows(TooManyOtpAttemptsException.class, () -> authService.verifyOtp(
                "+33123456789", wrongCode, UUID.randomUUID().toString()));
        logger.detachAppender(capturedLogs);
        String emittedLogs = capturedLogs.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        assertFalse(emittedLogs.contains(expiredCode));
        assertFalse(emittedLogs.contains(sentCode.get()));
        assertFalse(emittedLogs.contains(wrongCode));
        assertEquals(3, jdbc.queryForObject(
                "SELECT attempts FROM auth.otp_codes WHERE phone_number = '+33123456789' "
                        + "ORDER BY created_at DESC LIMIT 1", Integer.class));
        assertTrue(jdbc.queryForObject(
                "SELECT used FROM auth.otp_codes WHERE phone_number = '+33123456789' "
                        + "ORDER BY created_at DESC LIMIT 1", Boolean.class));
        assertThrows(TooManyOtpAttemptsException.class, () -> authService.verifyOtp(
                "+33123456789", wrongCode, UUID.randomUUID().toString()));
    }

    private UUID addUser(String email, String phone, String role) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users (id, email, phone_number, password_hash) VALUES (?, ?, ?, ?)",
                id, email, phone, passwordEncoder.encode("login-password"));
        jdbc.update("INSERT INTO auth.user_roles (user_id, role_id) "
                        + "SELECT ?, id FROM auth.roles WHERE name = ?",
                id, role);
        return id;
    }

    private Properties consumerProperties() {
        Properties properties = new Properties();
        properties.put(ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, kafka.getBootstrapServers());
        properties.put(ConsumerConfig.GROUP_ID_CONFIG, UUID.randomUUID().toString());
        properties.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        properties.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class.getName());
        properties.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class.getName());
        return properties;
    }

    private void assertEventsConform(List<String> values) throws Exception {
        JsonSchema schema;
        try (var input = Files.newInputStream(
                Path.of("..", "..", "contracts", "events", "auth-events.schema.json"))) {
            schema = JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V202012).getSchema(input);
        }
        for (String value : values) {
            JsonNode event = objectMapper.readTree(value);
            Set<ValidationMessage> errors = schema.validate(event);
            assertTrue(errors.isEmpty(), errors.toString());
        }
    }
}
