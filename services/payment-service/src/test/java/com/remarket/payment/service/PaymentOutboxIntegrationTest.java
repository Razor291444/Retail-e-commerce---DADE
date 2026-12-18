package com.remarket.payment.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.UUID;
import java.util.stream.Collectors;

import com.remarket.payment.PaymentApplication;
import com.remarket.payment.api.PaymentDtos.PaymentRequest;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.utility.DockerImageName;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(classes = PaymentApplication.class)
@AutoConfigureObservability
@ActiveProfiles("test")
class PaymentOutboxIntegrationTest {
    private static final String TOPIC = "payments-events-test";

    @Container
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16")
            .withInitScript("test-schemas.sql");

    @Container
    static final KafkaContainer kafka = new KafkaContainer(
            DockerImageName.parse("apache/kafka-native:3.8.0"));

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", () -> "payments_svc");
        registry.add("spring.datasource.password", () -> "test-payments-password");
        registry.add("spring.flyway.create-schemas", () -> true);
        registry.add("KAFKA_BOOTSTRAP_SERVERS", kafka::getBootstrapServers);
        registry.add("outbox.topic", () -> TOPIC);
        registry.add("outbox.poll-interval-ms", () -> 60_000);
        registry.add("payment.simulation.enabled", () -> true);
        registry.add("spring.profiles.active", () -> "test");
    }

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PaymentService paymentService;

    @Autowired
    private OutboxPublisher publisher;

    @Test
    void savesPaymentOnceAndPublishesBothSagaOutcomes() {
        UUID successOrder = UUID.randomUUID();
        UUID failedOrder = UUID.randomUUID();
        Logger logger = (Logger) LoggerFactory.getLogger(PaymentService.class);
        ListAppender<ILoggingEvent> capturedLogs = new ListAppender<>();
        capturedLogs.start();
        logger.addAppender(capturedLogs);
        PaymentService.PaymentResult paid = paymentService.create(
                new PaymentRequest(successOrder, 20_000L, "accepted", null), "key-paid", UUID.randomUUID().toString());
        PaymentService.PaymentResult failed = paymentService.create(
                new PaymentRequest(failedOrder, 20_000L, "refused", null), "key-failed", UUID.randomUUID().toString());
        PaymentService.PaymentResult duplicate = paymentService.create(
                new PaymentRequest(successOrder, 100L), "key-paid", UUID.randomUUID().toString());
        logger.detachAppender(capturedLogs);

        assertEquals("paid", paid.payment().status());
        assertEquals("failed", failed.payment().status());
        assertFalse(duplicate.created());
        assertEquals(paid.payment(), duplicate.payment());
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM payments.payments", Integer.class));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM payments.outbox", Integer.class));
        String emittedLogs = capturedLogs.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        assertFalse(emittedLogs.contains("key-paid"));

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
            assertTrue(values.stream().anyMatch(value -> value.contains("payment_succeeded")));
            assertTrue(values.stream().anyMatch(value -> value.contains("payment_failed")));
            assertTrue(values.stream().noneMatch(value -> value.contains("AMOUNT_LIMIT_EXCEEDED_200_EUR")
                    && value.contains("payment_succeeded")));
        }

        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('payments_svc', 'auth', 'USAGE')", Boolean.class));
        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('payments_svc', 'orders', 'USAGE')", Boolean.class));
        assertFalse(jdbc.queryForObject(
                "SELECT has_schema_privilege('payments_svc', 'inventory', 'USAGE')", Boolean.class));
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
}
