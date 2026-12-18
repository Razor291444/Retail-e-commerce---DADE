package com.remarket.auth.api;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.remarket.auth.security.JwtKeyMaterial;
import com.remarket.auth.service.AuthService;
import com.remarket.auth.service.AuthService.LoginResult;
import com.remarket.auth.api.AuthDtos.TokenResponse;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AuthController.class)
@Import(com.remarket.auth.security.SecurityConfiguration.class)
class AuthControllerTest {
    private static final String EXPO_WEB_ORIGIN = "http://localhost:8088";

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private AuthService authService;

    @MockBean
    private JwtDecoder jwtDecoder;

    @MockBean
    private JwtKeyMaterial jwtKeyMaterial;

    @Test
    void returnsAccessAndRefreshTokensOnValidLogin() throws Exception {
        when(authService.login(eq("member@example.test"), eq("correct-password"), anyString()))
                .thenReturn(new LoginResult(
                        new TokenResponse(
                                "signed-access-token",
                                "opaque-refresh-token",
                                "Bearer",
                                List.of("customer"),
                                900, "member@example.test"),
                        true));

        mockMvc.perform(post("/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"member@example.test\",\"password\":\"correct-password\"}"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(jsonPath("$.roles[0]").value("customer"))
                .andExpect(jsonPath("$.expires_in").value(900));

        verify(authService).login(eq("member@example.test"), eq("correct-password"), anyString());
    }

    @Test
    void registersWithoutLoginAndRefusesAShortPassword() throws Exception {
        when(authService.register(eq("new@example.test"), eq("motdepasse"), anyString()))
                .thenReturn(new TokenResponse("access", "refresh", "Bearer", List.of("customer"), 900, "new@example.test"));

        mockMvc.perform(post("/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"new@example.test\",\"password\":\"motdepasse\",\"role\":\"admin\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.roles[0]").value("customer"));
        mockMvc.perform(post("/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"new@example.test\",\"password\":\"court\"}"))
                .andExpect(status().is4xxClientError());
    }

    @Test
    void returnsUnauthorizedForInvalidCredentials() throws Exception {
        when(authService.login(eq("member@example.test"), eq("wrong-password"), anyString()))
                .thenReturn(new LoginResult(null, false));

        mockMvc.perform(post("/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"member@example.test\",\"password\":\"wrong-password\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void allowsExpoWebLoginPreflight() throws Exception {
        mockMvc.perform(options("/v1/auth/login")
                        .header("Origin", EXPO_WEB_ORIGIN)
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "content-type,x-request-id"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", EXPO_WEB_ORIGIN))
                .andExpect(header().string("Access-Control-Allow-Methods", containsString("POST")))
                .andExpect(header().string("Access-Control-Allow-Headers", containsString("x-request-id")));
    }

    @Test
    void rejectsUnlistedWebOrigins() throws Exception {
        mockMvc.perform(options("/v1/auth/login")
                        .header("Origin", "https://untrusted.example")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden());
    }

    @Test
    void requiresAuthenticationForLogout() throws Exception {
        mockMvc.perform(post("/v1/auth/logout")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refresh_token\":\"opaque-refresh-token\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void deniesAdminApiToCustomerRole() throws Exception {
        mockMvc.perform(get("/v1/admin/users")
                        .with(jwt().authorities(
                                new SimpleGrantedAuthority("ROLE_CUSTOMER"))))
                .andExpect(status().isForbidden());
    }
}
