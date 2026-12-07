package com.remarket.auth.api;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.remarket.auth.security.JwtKeyMaterial;
import com.remarket.auth.service.AuthService;
import com.remarket.auth.service.AuthService.LoginResult;
import com.remarket.auth.api.AuthDtos.TokenResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AuthController.class)
@Import(com.remarket.auth.security.SecurityConfiguration.class)
class AuthControllerTest {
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
                        new TokenResponse("signed-access-token", "opaque-refresh-token", "Bearer"), true));

        mockMvc.perform(post("/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"member@example.test\",\"password\":\"correct-password\"}"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Request-ID"));

        verify(authService).login(eq("member@example.test"), eq("correct-password"), anyString());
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
}
