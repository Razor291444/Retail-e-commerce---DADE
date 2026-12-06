package com.remarket.auth.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

class JwtServiceTest {
    @Test
    void signsOnlyIdentityAndRoleClaimsAndAdvertisesTheKeyId() throws Exception {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("test");
        JwtKeyMaterial keys = new JwtKeyMaterial(
                environment,
                "",
                "",
                "test-kid");
        keys.load();

        UUID userId = UUID.randomUUID();
        SignedJWT token = SignedJWT.parse(
                new JwtService(keys, 15).issue(userId, List.of("admin", "customer")));

        assertTrue(token.verify(new RSASSAVerifier(keys.publicKey())));
        assertEquals("test-kid", token.getHeader().getKeyID());
        assertEquals(userId.toString(), token.getJWTClaimsSet().getSubject());
        assertEquals(List.of("admin", "customer"), token.getJWTClaimsSet().getStringListClaim("roles"));
        assertEquals(Set.of("sub", "roles", "iat", "exp"), token.getJWTClaimsSet().getClaims().keySet());
    }

    @Test
    void decoderRejectsExpiredAndForgedAccessTokens() throws Exception {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("test");
        JwtKeyMaterial keys = new JwtKeyMaterial(environment, "", "", "test-kid");
        keys.load();
        JwtDecoder decoder = NimbusJwtDecoder.withPublicKey(keys.publicKey())
                .signatureAlgorithm(SignatureAlgorithm.RS256)
                .build();

        JWTClaimsSet expiredClaims = new JWTClaimsSet.Builder()
                .subject(UUID.randomUUID().toString())
                .claim("roles", List.of("customer"))
                .issueTime(Date.from(Instant.now().minusSeconds(120)))
                .expirationTime(Date.from(Instant.now().minusSeconds(60)))
                .build();
        SignedJWT expired = new SignedJWT(
                new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(keys.keyId()).build(),
                expiredClaims);
        expired.sign(new RSASSASigner(keys.privateKey()));
        assertThrows(JwtException.class, () -> decoder.decode(expired.serialize()));

        String encodedToken = new JwtService(keys, 15).issue(UUID.randomUUID(), List.of("admin"));
        MockEnvironment otherEnvironment = new MockEnvironment();
        otherEnvironment.setActiveProfiles("test");
        JwtKeyMaterial otherKeys = new JwtKeyMaterial(otherEnvironment, "", "", "other-kid");
        otherKeys.load();
        SignedJWT signedToken = SignedJWT.parse(encodedToken);
        SignedJWT forgedJwt = new SignedJWT(signedToken.getHeader(), signedToken.getJWTClaimsSet());
        forgedJwt.sign(new RSASSASigner(otherKeys.privateKey()));
        assertThrows(JwtException.class, () -> decoder.decode(forgedJwt.serialize()));
    }

    @Test
    void doesNotGenerateAnEphemeralKeyOutsideTheTestProfile() {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("dev");
        JwtKeyMaterial keys = new JwtKeyMaterial(environment, "", "", "dev-kid");

        assertThrows(IllegalStateException.class, keys::load);
    }
}
