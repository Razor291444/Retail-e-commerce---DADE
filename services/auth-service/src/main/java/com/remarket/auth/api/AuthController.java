package com.remarket.auth.api;

import java.util.List;
import java.util.UUID;

import com.remarket.auth.api.AuthDtos.AssignRoleRequest;
import com.remarket.auth.api.AuthDtos.CreateUserRequest;
import com.remarket.auth.api.AuthDtos.LoginRequest;
import com.remarket.auth.api.AuthDtos.OtpAccepted;
import com.remarket.auth.api.AuthDtos.OtpRequest;
import com.remarket.auth.api.AuthDtos.OtpVerifyRequest;
import com.remarket.auth.api.AuthDtos.RegisterRequest;
import com.remarket.auth.api.AuthDtos.TokenRequest;
import com.remarket.auth.api.AuthDtos.TokenResponse;
import com.remarket.auth.api.AuthDtos.UpdateUserRequest;
import com.remarket.auth.api.AuthDtos.UserView;
import com.remarket.auth.security.RequestIdFilter;
import com.remarket.auth.service.AuthService;
import com.remarket.auth.service.AuthService.LoginResult;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping
public class AuthController {
    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/v1/auth/login")
    public ResponseEntity<TokenResponse> login(
            @Valid @RequestBody LoginRequest request,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId) {
        return tokenResponse(authService.login(request.email(), request.password(), requestId),
                "Email ou mot de passe incorrect.");
    }

    @PostMapping("/v1/auth/register")
    public ResponseEntity<TokenResponse> register(
            @Valid @RequestBody RegisterRequest request,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(authService.register(request.email(), request.password(), requestId));
    }

    @PostMapping("/v1/auth/refresh")
    public TokenResponse refresh(
            @Valid @RequestBody TokenRequest request,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId) {
        return authService.refresh(request.refresh_token(), requestId);
    }

    @PostMapping("/v1/auth/logout")
    public ResponseEntity<Void> logout(
            @Valid @RequestBody TokenRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        authService.logout(request.refresh_token(), UUID.fromString(jwt.getSubject()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/v1/auth/otp/request")
    public ResponseEntity<OtpAccepted> requestOtp(
            @Valid @RequestBody OtpRequest request,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId) {
        boolean realSms = authService.requestOtp(request.phone_number(), requestId);
        return ResponseEntity.accepted().body(new OtpAccepted("accepted", realSms));
    }

    @PostMapping("/v1/auth/otp/verify")
    public ResponseEntity<TokenResponse> verifyOtp(
            @Valid @RequestBody OtpVerifyRequest request,
            @RequestAttribute(RequestIdFilter.MDC_KEY) String requestId) {
        return tokenResponse(authService.verifyOtp(
                request.phone_number(), request.code(), requestId), "Code incorrect ou expiré.");
    }

    @GetMapping("/v1/admin/users")
    @PreAuthorize("hasRole('ADMIN')")
    public List<UserView> users() {
        return authService.listUsers();
    }

    @PostMapping("/v1/admin/roles")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> assignRole(
            @Valid @RequestBody AssignRoleRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        authService.assignRole(request.user_id(), request.role(), UUID.fromString(jwt.getSubject()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/v1/admin/users")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<UserView> createUser(
            @Valid @RequestBody CreateUserRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.status(HttpStatus.CREATED).body(authService.createUser(
                request.email(), request.password(), request.role(), request.phone_number(),
                UUID.fromString(jwt.getSubject())));
    }

    @PatchMapping("/v1/admin/users/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> updateUser(
            @PathVariable UUID id,
            @Valid @RequestBody UpdateUserRequest request,
            @AuthenticationPrincipal Jwt jwt) {
        UUID adminId = UUID.fromString(jwt.getSubject());
        if (request.phone_number() != null) {
            authService.setPhoneNumber(id, request.phone_number(), adminId);
        }
        if (request.is_active() != null) {
            authService.setActive(id, request.is_active(), adminId);
        }
        return ResponseEntity.noContent().build();
    }

    private ResponseEntity<TokenResponse> tokenResponse(LoginResult result, String refusal) {
        if (!result.authenticated()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, refusal);
        }
        return ResponseEntity.ok(result.tokens());
    }
}
