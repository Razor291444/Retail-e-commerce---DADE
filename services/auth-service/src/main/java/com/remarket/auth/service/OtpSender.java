package com.remarket.auth.service;

public interface OtpSender {
    default void ensureAvailable() {
    }

    /** Faux quand aucun fournisseur de SMS n'est configuré : le code s'affiche alors sur le téléphone de démonstration. */
    default boolean sendsRealSms() {
        return true;
    }

    void send(String phoneNumber, String code);
}
