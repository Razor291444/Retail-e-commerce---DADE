package com.market.catalog.entity;

import java.time.Instant;
import java.util.Map;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.mapping.Document;
import org.springframework.data.mongodb.core.mapping.Field;

/** Un document de la collection "catalog". Noms MongoDB en snake_case via @Field. */
@Document(collection = "catalog")
public class ProductEntity {

    @Id
    private String id;                 // _id technique de MongoDB, jamais exposé

    @Field("product_id")
    private Integer productId;         // identifiant métier partagé avec PostgreSQL

    private String barcode;

    @Field("seller_id")
    private Long sellerId;

    private String name;
    private String brand;
    private String category;
    private String subcategory;

    @Field("price_cents")
    private Integer priceCents;

    private String currency;
    private String status;             // "active" ou "inactive" en base

    @Field("image_url")
    private String imageUrl;

    private Map<String, Object> attributes;   // champ libre

    private Boolean ordered;           // vrai dès la première commande : suppression interdite

    @Field("initial_stock")
    private Map<String, Object> initialStock;   // stock de départ, gardé pour pouvoir relancer la saga

    @Field("created_at")
    private Instant createdAt;

    @Field("updated_at")
    private Instant updatedAt;

    // Getters et setters : voir ci-dessous
        public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public Integer getProductId() { return productId; }
    public void setProductId(Integer productId) { this.productId = productId; }

    public String getBarcode() { return barcode; }
    public void setBarcode(String barcode) { this.barcode = barcode; }

    public Long getSellerId() { return sellerId; }
    public void setSellerId(Long sellerId) { this.sellerId = sellerId; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getBrand() { return brand; }
    public void setBrand(String brand) { this.brand = brand; }

    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }

    public String getSubcategory() { return subcategory; }
    public void setSubcategory(String subcategory) { this.subcategory = subcategory; }

    public Integer getPriceCents() { return priceCents; }
    public void setPriceCents(Integer priceCents) { this.priceCents = priceCents; }

    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getImageUrl() { return imageUrl; }
    public void setImageUrl(String imageUrl) { this.imageUrl = imageUrl; }

    public Map<String, Object> getAttributes() { return attributes; }
    public void setAttributes(Map<String, Object> attributes) { this.attributes = attributes; }

    public boolean isOrdered() { return Boolean.TRUE.equals(ordered); }
    public void setOrdered(Boolean ordered) { this.ordered = ordered; }

    public Map<String, Object> getInitialStock() { return initialStock; }
    public void setInitialStock(Map<String, Object> initialStock) { this.initialStock = initialStock; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
