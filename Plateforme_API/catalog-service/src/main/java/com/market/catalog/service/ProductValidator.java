package com.market.catalog.service;

import com.market.catalog.exception.CatalogException;
import com.market.catalog.exception.ErrorCode;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

@Component
public class ProductValidator {

    private static final Pattern BARCODE = Pattern.compile("^[0-9]{8,14}$");

    public void requireBarcode(String barcode) {
        if (barcode == null || !BARCODE.matcher(barcode).matches()) {
            throw invalid("Le code-barres doit contenir 8 à 14 chiffres");
        }
    }

    public void requireName(String name) {
        if (name == null || name.isBlank() || name.length() > 200) {
            throw invalid("Le nom est obligatoire (200 caractères maximum)");
        }
    }

    public void requireCategory(String category) {
        if (category == null || category.isBlank()) {
            throw invalid("La catégorie est obligatoire");
        }
    }

    public void requirePrice(Integer priceCents) {
        if (priceCents == null || priceCents < 0) {
            throw invalid("Le prix doit être un entier positif ou nul, en centimes");
        }
    }

    private CatalogException invalid(String message) {
        return new CatalogException(ErrorCode.VALIDATION_ERROR, message);
    }
}