package com.remarket.auth.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.remarket.auth.api.ApiException;
import com.remarket.auth.api.AuthDtos.TokenResponse;
import com.remarket.auth.api.AuthDtos.UserView;
import com.remarket.auth.security.JwtService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.remarket.auth.api.TooManyOtpAttemptsException;

@Service
public class AuthService {
    private static final String INVALID_CREDENTIALS = "Session expirée, reconnectez-vous.";
    private static final String CUSTOMER_ROLE = "customer";
    private static final int OTP_MAX_REQUESTS = 5;      // par numéro et par quart d'heure : un SMS coûte de l'argent
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final OtpSender otpSender;
    private final ObjectMapper objectMapper;
    private final long accessTokenMinutes;
    private final int otpLifetimeMinutes;
    private final int otpMaxAttempts;
    private final SecureRandom secureRandom = new SecureRandom();
    private final String dummyPasswordHash;

    public AuthService(
            JdbcTemplate jdbc,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            OtpSender otpSender,
            ObjectMapper objectMapper,
            @Value("${security.jwt.access-token-minutes:15}") long accessTokenMinutes,
            @Value("${security.otp.lifetime-minutes:5}") int otpLifetimeMinutes,
            @Value("${security.otp.max-attempts:3}") int otpMaxAttempts) {
        this.jdbc = jdbc;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.otpSender = otpSender;
        this.objectMapper = objectMapper;
        this.accessTokenMinutes = accessTokenMinutes;
        this.otpLifetimeMinutes = otpLifetimeMinutes;
        this.otpMaxAttempts = otpMaxAttempts;
        this.dummyPasswordHash = passwordEncoder.encode(UUID.randomUUID().toString());
    }

    @Transactional
    public LoginResult login(String email, String password, String requestId) {
        List<UserRecord> users = jdbc.query(
                "SELECT id, password_hash FROM auth.users WHERE email = ? AND is_active = TRUE",
                (result, row) -> new UserRecord(result.getObject("id", UUID.class),
                        result.getString("password_hash")),
                email.toLowerCase(java.util.Locale.ROOT));
        UserRecord user = users.isEmpty() ? null : users.getFirst();
        boolean validPassword = passwordEncoder.matches(
                password, user == null ? dummyPasswordHash : user.passwordHash());
        if (user == null || !validPassword) {
            recordAudit("authentication_failed", user == null ? null : user.id(),
                    "/v1/auth/login", 401);
            enqueue("authentication_failed", user == null ? null : user.id().toString(),
                    Map.of("status_code", 401), requestId);
            return new LoginResult(null, false);
        }
        List<String> roles = rolesFor(user.id());
        TokenResponse tokens = issueTokens(user.id(), roles);
        recordAudit("user_authenticated", user.id(), "/v1/auth/login", 200);
        enqueue("user_authenticated", user.id().toString(),
                Map.of("user_sub", user.id().toString()), requestId);
        return new LoginResult(tokens, true);
    }

    @Transactional
    public TokenResponse refresh(String rawToken, String requestId) {
        String oldHash = sha256(rawToken);
        List<TokenRecord> rows = jdbc.query(
                "SELECT id, user_id, expires_at, revoked FROM auth.refresh_tokens "
                        + "WHERE token_hash = ? FOR UPDATE",
                (result, row) -> new TokenRecord(
                        result.getObject("id", UUID.class),
                        result.getObject("user_id", UUID.class),
                        result.getTimestamp("expires_at").toInstant(),
                        result.getBoolean("revoked")),
                oldHash);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
        }
        TokenRecord old = rows.getFirst();
        if (old.revoked() || !old.expiresAt().isAfter(Instant.now())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS);
        }
        List<String> roles = rolesFor(old.userId());
        jdbc.update("UPDATE auth.refresh_tokens SET revoked = TRUE WHERE id = ?", old.id());
        TokenResponse tokens = issueTokens(old.userId(), roles);
        enqueue("token_refreshed", old.userId().toString(),
                Map.of("user_sub", old.userId().toString()), requestId);
        return tokens;
    }

    @Transactional
    public void logout(String rawToken, UUID userId) {
        jdbc.update(
                "UPDATE auth.refresh_tokens SET revoked = TRUE "
                        + "WHERE token_hash = ? AND user_id = ? AND revoked = FALSE",
                sha256(rawToken), userId);
    }

    /** Vrai si un vrai SMS part, faux en mode démonstration. */
    @Transactional
    public boolean requestOtp(String phoneNumber, String requestId) {
        otpSender.ensureAvailable();
        List<UUID> users = jdbc.query(
                "SELECT id FROM auth.users WHERE phone_number = ? AND is_active = TRUE",
                (result, row) -> result.getObject("id", UUID.class), phoneNumber);
        if (!users.isEmpty()) {
            Integer recent = jdbc.queryForObject(
                    "SELECT count(*) FROM auth.otp_codes WHERE phone_number = ? "
                            + "AND created_at > now() - interval '15 minutes'", Integer.class, phoneNumber);
            if (recent != null && recent >= OTP_MAX_REQUESTS) {
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,
                        "Trop de codes demandés. Réessayez dans quelques minutes.");
            }
            String code = String.format("%06d", secureRandom.nextInt(1_000_000));
            jdbc.update(
                    "INSERT INTO auth.otp_codes (id, phone_number, code_hash, expires_at) "
                            + "VALUES (?, ?, ?, ?)",
                    UUID.randomUUID(), phoneNumber, passwordEncoder.encode(code),
                    OffsetDateTime.ofInstant(
                            Instant.now().plus(otpLifetimeMinutes, ChronoUnit.MINUTES), ZoneOffset.UTC));
            otpSender.send(phoneNumber, code);
        }
        enqueue("otp_requested", null, Map.of("requested", true), requestId);
        return otpSender.sendsRealSms();
    }

    @Transactional(noRollbackFor = TooManyOtpAttemptsException.class)
    public LoginResult verifyOtp(String phoneNumber, String code, String requestId) {
        List<OtpRecord> codes = jdbc.query(
                "SELECT id, code_hash, attempts, expires_at, used FROM auth.otp_codes "
                        + "WHERE phone_number = ? "
                        + "ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
                (result, row) -> new OtpRecord(
                        result.getObject("id", UUID.class),
                        result.getString("code_hash"),
                        result.getInt("attempts"),
                        result.getTimestamp("expires_at").toInstant(),
                        result.getBoolean("used")),
                phoneNumber);
        if (codes.isEmpty()) {
            return otpFailure(requestId);
        }
        OtpRecord otp = codes.getFirst();
        if (!otp.expiresAt().isAfter(Instant.now())) {
            jdbc.update("UPDATE auth.otp_codes SET used = TRUE WHERE id = ?", otp.id());
            return otpFailure(requestId);
        }
        if (otp.attempts() >= otpMaxAttempts) {
            recordAudit("authentication_failed", null, "/v1/auth/otp/verify", 429);
            enqueue("authentication_failed", null, Map.of("status_code", 429), requestId);
            throw new TooManyOtpAttemptsException();
        }
        if (otp.used()) {
            return otpFailure(requestId);
        }
        if (!passwordEncoder.matches(code, otp.codeHash())) {
            int attempts = otp.attempts() + 1;
            jdbc.update("UPDATE auth.otp_codes SET attempts = ?, used = ? WHERE id = ?",
                    attempts, attempts >= otpMaxAttempts, otp.id());
            if (attempts >= otpMaxAttempts) {
                recordAudit("authentication_failed", null, "/v1/auth/otp/verify", 429);
                enqueue("authentication_failed", null, Map.of("status_code", 429), requestId);
                throw new TooManyOtpAttemptsException();
            }
            return otpFailure(requestId);
        }
        jdbc.update("UPDATE auth.otp_codes SET used = TRUE WHERE id = ?", otp.id());
        List<UUID> users = jdbc.query(
                "SELECT id FROM auth.users WHERE phone_number = ? AND is_active = TRUE",
                (result, row) -> result.getObject("id", UUID.class), phoneNumber);
        if (users.isEmpty()) {
            return otpFailure(requestId);
        }
        UUID userId = users.getFirst();
        TokenResponse tokens = issueTokens(userId, rolesFor(userId));
        recordAudit("user_authenticated", userId, "/v1/auth/otp/verify", 200);
        enqueue("user_authenticated", userId.toString(),
                Map.of("user_sub", userId.toString()), requestId);
        return new LoginResult(tokens, true);
    }

    public List<UserView> listUsers() {
        return jdbc.query(
                "SELECT u.id, u.email, u.is_active, u.phone_number, "
                        + "COALESCE(array_agg(r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles "
                        + "FROM auth.users u LEFT JOIN auth.user_roles ur ON ur.user_id = u.id "
                        + "LEFT JOIN auth.roles r ON r.id = ur.role_id "
                        + "GROUP BY u.id ORDER BY u.created_at DESC",
                (result, row) -> new UserView(
                        result.getObject("id", UUID.class),
                        result.getString("email"),
                        result.getBoolean("is_active"),
                        List.of((String[]) result.getArray("roles").getArray()),
                        result.getString("phone_number")));
    }

    /** Inscription depuis l'application : toujours le rôle client, et la personne est connectée tout de suite. */
    @Transactional
    public TokenResponse register(String email, String password, String requestId) {
        UUID userId = insertUser(email.toLowerCase(java.util.Locale.ROOT), password, CUSTOMER_ROLE);
        TokenResponse tokens = issueTokens(userId, List.of(CUSTOMER_ROLE));
        recordAudit("user_registered", userId, "/v1/auth/register", 201);
        enqueue("user_registered", userId.toString(), Map.of("user_sub", userId.toString()), requestId);
        return tokens;
    }

    @Transactional
    public UserView createUser(String email, String password, String roleName, String phoneNumber, UUID adminId) {
        String normalizedEmail = email.toLowerCase(java.util.Locale.ROOT);
        UUID userId = insertUser(normalizedEmail, password, roleName);
        if (phoneNumber != null) {
            savePhoneNumber(userId, phoneNumber);
        }
        recordAudit("user_created", adminId, "/v1/admin/users", 201);
        return new UserView(userId, normalizedEmail, true, List.of(roleName), phoneNumber);
    }

    /** Donne un seul rôle à l'utilisateur. Ses sessions sont fermées : l'ancien rôle ne survit pas au refresh. */
    @Transactional
    public void assignRole(UUID userId, String roleName, UUID adminId) {
        long roleId = roleId(roleName);
        requireOtherUser(userId, adminId);
        jdbc.update("DELETE FROM auth.user_roles WHERE user_id = ?", userId);
        jdbc.update("INSERT INTO auth.user_roles (user_id, role_id) VALUES (?, ?)", userId, roleId);
        revokeSessions(userId);
        recordAudit("role_changed", adminId, "/v1/admin/roles", 204);
    }

    @Transactional
    public void setActive(UUID userId, boolean active, UUID adminId) {
        requireOtherUser(userId, adminId);
        jdbc.update("UPDATE auth.users SET is_active = ? WHERE id = ?", active, userId);
        revokeSessions(userId);
        recordAudit(active ? "user_enabled" : "user_disabled", adminId, "/v1/admin/users/{id}", 204);
    }

    /** Numéro utilisé pour la connexion par SMS. Vide : la connexion par SMS est désactivée pour ce compte. */
    @Transactional
    public void setPhoneNumber(UUID userId, String phoneNumber, UUID adminId) {
        requireUser(userId);
        savePhoneNumber(userId, phoneNumber.isEmpty() ? null : phoneNumber);
        recordAudit("phone_changed", adminId, "/v1/admin/users/{id}", 204);
    }

    private UUID insertUser(String email, String password, String roleName) {
        long roleId = roleId(roleName);
        UUID userId = UUID.randomUUID();
        int inserted = jdbc.update(
                "INSERT INTO auth.users (id, email, password_hash) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING",
                userId, email, passwordEncoder.encode(password));
        if (inserted == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "Un compte existe déjà avec cet email.");
        }
        jdbc.update("INSERT INTO auth.user_roles (user_id, role_id) VALUES (?, ?)", userId, roleId);
        return userId;
    }

    private void savePhoneNumber(UUID userId, String phoneNumber) {
        try {
            jdbc.update("UPDATE auth.users SET phone_number = ? WHERE id = ?", phoneNumber, userId);
        } catch (DuplicateKeyException exception) {
            throw new ApiException(HttpStatus.CONFLICT, "Un autre compte utilise déjà ce numéro.", exception);
        }
    }

    private long roleId(String roleName) {
        return jdbc.query("SELECT id FROM auth.roles WHERE name = ?",
                        (result, row) -> result.getLong("id"), roleName.toLowerCase(java.util.Locale.ROOT))
                .stream().findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Rôle inconnu."));
    }

    /** Un administrateur ne peut pas se bloquer lui-même : la plateforme garderait zéro administrateur. */
    private void requireOtherUser(UUID userId, UUID adminId) {
        if (userId.equals(adminId)) {
            throw new ApiException(HttpStatus.CONFLICT, "Vous ne pouvez pas modifier votre propre accès.");
        }
        requireUser(userId);
    }

    private void requireUser(UUID userId) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM auth.users WHERE id = ?", Integer.class, userId);
        if (count == null || count == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Utilisateur introuvable.");
        }
    }

    private void revokeSessions(UUID userId) {
        jdbc.update("UPDATE auth.refresh_tokens SET revoked = TRUE WHERE user_id = ? AND revoked = FALSE", userId);
    }

    private LoginResult otpFailure(String requestId) {
        recordAudit("authentication_failed", null, "/v1/auth/otp/verify", 401);
        enqueue("authentication_failed", null, Map.of("status_code", 401), requestId);
        return new LoginResult(null, false);
    }

    private List<String> rolesFor(UUID userId) {
        return jdbc.query(
                "SELECT r.name FROM auth.roles r JOIN auth.user_roles ur ON ur.role_id = r.id "
                        + "WHERE ur.user_id = ? ORDER BY r.name",
                (result, row) -> result.getString("name"), userId);
    }

    private TokenResponse issueTokens(UUID userId, List<String> roles) {
        String refreshToken = randomToken();
        jdbc.update(
                "INSERT INTO auth.refresh_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)",
                UUID.randomUUID(), userId, sha256(refreshToken),
                OffsetDateTime.ofInstant(
                        Instant.now().plus(30, ChronoUnit.DAYS), ZoneOffset.UTC));
        return new TokenResponse(
                jwtService.issue(userId, roles),
                refreshToken,
                "Bearer",
                List.copyOf(roles),
                accessTokenMinutes * 60,
                jdbc.queryForObject("SELECT email FROM auth.users WHERE id = ?", String.class, userId));
    }

    private String randomToken() {
        byte[] bytes = new byte[48];
        secureRandom.nextBytes(bytes);
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private void recordAudit(
            String type, UUID subject, String endpoint, int status) {
        jdbc.update(
                "INSERT INTO auth.api_audit_logs (id, event_type, user_sub, endpoint, status_code) "
                        + "VALUES (?, ?, ?, ?, ?)",
                UUID.randomUUID(), type, subject, endpoint, status);
    }

    private void enqueue(
            String type, String aggregateId, Map<String, Object> payload, String correlationId) {
        Map<String, Object> event = Map.of(
                "event_id", UUID.randomUUID().toString(),
                "event_type", type,
                "event_version", 1,
                "source", "auth-service",
                "occurred_at", Instant.now().truncatedTo(ChronoUnit.MILLIS).toString(),
                "correlation_id", correlationId,
                "payload", payload);
        try {
            jdbc.update(
                    "INSERT INTO auth.outbox (id, event_type, aggregate_id, payload) "
                            + "VALUES (?, ?, ?, CAST(? AS jsonb))",
                    UUID.fromString((String) event.get("event_id")), type, aggregateId,
                    objectMapper.writeValueAsString(event));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to serialize authentication event", exception);
        }
    }

    public record LoginResult(TokenResponse tokens, boolean authenticated) {
    }

    private record UserRecord(UUID id, String passwordHash) {
    }

    private record TokenRecord(UUID id, UUID userId, Instant expiresAt, boolean revoked) {
    }

    private record OtpRecord(UUID id, String codeHash, int attempts, Instant expiresAt, boolean used) {
    }
}
