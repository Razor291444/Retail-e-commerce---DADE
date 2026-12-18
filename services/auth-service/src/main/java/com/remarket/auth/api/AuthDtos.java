package com.remarket.auth.api;

import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public final class AuthDtos {
    private static final String PHONE = "^\\+[1-9][0-9]{7,14}$";

    private AuthDtos() {
    }

    public record LoginRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(max = 256) String password) {
    }

    /** Inscription d'un client. Le rôle n'est pas demandé : il est toujours « customer ». 72 caractères : limite de bcrypt. */
    public record RegisterRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(min = 8, max = 72) String password) {
    }

    public record TokenRequest(@NotBlank @Size(max = 256) String refresh_token) {
    }

    public record OtpRequest(
            @NotBlank @Pattern(regexp = PHONE) String phone_number) {
    }

    public record OtpVerifyRequest(
            @NotBlank @Pattern(regexp = PHONE) String phone_number,
            @NotBlank @Pattern(regexp = "^[0-9]{6}$") String code) {
    }

    public record TokenResponse(
            String access_token,
            String refresh_token,
            String token_type,
            List<String> roles,
            long expires_in,
            String email) {
    }

    /** real_sms : faux quand le code s'affiche sur le téléphone de démonstration. Identique que le numéro soit connu ou non. */
    public record OtpAccepted(String status, boolean real_sms) {
    }

    public record UserView(UUID id, String email, boolean is_active, List<String> roles, String phone_number) {
    }

    public record AssignRoleRequest(@NotNull UUID user_id, @NotBlank String role) {
    }

    public record CreateUserRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(min = 12, max = 72) String password,
            @NotBlank String role,
            @Pattern(regexp = PHONE) String phone_number) {
    }

    /** Seuls les champs envoyés changent. Un numéro vide retire le téléphone. */
    public record UpdateUserRequest(Boolean is_active, @Pattern(regexp = "^$|" + PHONE) String phone_number) {
    }
}
