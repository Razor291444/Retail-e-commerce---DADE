package com.remarket.auth.service;

public interface OtpSender {
    default void ensureAvailable() {
    }

    void send(String phoneNumber, String code);
}
