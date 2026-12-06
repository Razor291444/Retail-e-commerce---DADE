package com.remarket.auth.security;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

@Component
public class JwtKeyMaterial {
    private final Environment environment;
    private final String privateKeyPath;
    private final String publicKeyPath;
    private final String keyId;
    private RSAPrivateKey privateKey;
    private RSAPublicKey publicKey;

    public JwtKeyMaterial(
            Environment environment,
            @Value("${security.jwt.private-key-path:}") String privateKeyPath,
            @Value("${security.jwt.public-key-path:}") String publicKeyPath,
            @Value("${security.jwt.key-id}") String keyId) {
        this.environment = environment;
        this.privateKeyPath = privateKeyPath;
        this.publicKeyPath = publicKeyPath;
        this.keyId = keyId;
    }

    @PostConstruct
    void load() {
        try {
            if (environment.acceptsProfiles(Profiles.of("test"))
                    && (privateKeyPath.isBlank() || publicKeyPath.isBlank())) {
                KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
                generator.initialize(2048);
                KeyPair pair = generator.generateKeyPair();
                privateKey = (RSAPrivateKey) pair.getPrivate();
                publicKey = (RSAPublicKey) pair.getPublic();
                return;
            }
            if (privateKeyPath.isBlank() || publicKeyPath.isBlank()) {
                throw new IllegalStateException("JWT private and public key paths must be configured");
            }
            KeyFactory factory = KeyFactory.getInstance("RSA");
            privateKey = (RSAPrivateKey) factory.generatePrivate(
                    new PKCS8EncodedKeySpec(decodePem(Files.readString(Path.of(privateKeyPath)))));
            publicKey = (RSAPublicKey) factory.generatePublic(
                    new X509EncodedKeySpec(decodePem(Files.readString(Path.of(publicKeyPath)))));
        } catch (IOException | java.security.GeneralSecurityException exception) {
            throw new IllegalStateException("Unable to load JWT RSA keys", exception);
        }
    }

    private byte[] decodePem(String pem) {
        String encoded = pem.replaceAll("-----BEGIN [^-]+-----", "")
                .replaceAll("-----END [^-]+-----", "")
                .replaceAll("\\s", "");
        return Base64.getDecoder().decode(encoded.getBytes(StandardCharsets.US_ASCII));
    }

    public RSAPrivateKey privateKey() {
        return privateKey;
    }

    public RSAPublicKey publicKey() {
        return publicKey;
    }

    public String keyId() {
        return keyId;
    }
}
