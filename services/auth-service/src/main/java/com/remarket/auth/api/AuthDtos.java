package com.remarket.auth.api;

import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public final class AuthDtos {
    private AuthDtos() {
    }

    public record LoginRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(max = 256) String password) {
    }

    public record TokenRequest(@NotBlank @Size(max = 256) String refresh_token) {
    }

    public record OtpRequest(
            @NotBlank @Pattern(regexp = "^\\+[1-9][0-9]{7,14}$") String phone_number) {
    }

    public record OtpVerifyRequest(
            @NotBlank @Pattern(regexp = "^\\+[1-9][0-9]{7,14}$") String phone_number,
            @NotBlank @Pattern(regexp = "^[0-9]{6}$") String code) {
    }

    public record TokenResponse(
            String access_token,
            String refresh_token,
            String token_type,
            List<String> roles,
            long expires_in) {
    }

    public record OtpAccepted(String status) {
    }

    public record UserView(UUID id, String email, boolean is_active, List<String> roles) {
    }

    public record AssignRoleRequest(@NotNull UUID user_id, @NotBlank String role) {
    }

    public record CreateUserRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(min = 12, max = 72) String password,
            @NotBlank String role) {
    }

    public record UpdateUserRequest(@NotNull Boolean is_active) {
    }
}
