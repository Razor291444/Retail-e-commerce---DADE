package com.market.catalog.service;

import com.market.catalog.dto.CreateProductInput;
import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.dto.ProductPageDto;
import com.market.catalog.dto.ProductStatus;
import com.market.catalog.entity.ProductEntity;
import com.market.catalog.mapper.ProductMapper;
import com.market.catalog.repository.ProductIdGenerator;
import com.market.catalog.repository.ProductRepository;
import com.market.catalog.repository.ProductSearchRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Optional;
import org.springframework.stereotype.Service;
import com.market.catalog.dto.UpdateProductInput;
import com.market.catalog.exception.CatalogException;
import com.market.catalog.exception.ErrorCode;
import com.market.catalog.event.CatalogEventWriter;

@Service
public class ProductService {

    private static final int MAX_LIMIT = 100;

    private final ProductRepository repository;
    private final ProductSearchRepository searchRepository;
    private final ProductIdGenerator idGenerator;
    private final ProductValidator validator;
    private final ProductMapper mapper;
    private final CatalogEventWriter events;

    public ProductService(ProductRepository repository,
                          ProductSearchRepository searchRepository,
                          ProductIdGenerator idGenerator,
                          ProductValidator validator,
                          ProductMapper mapper,
                          CatalogEventWriter events) {
        this.repository = repository;
        this.searchRepository = searchRepository;
        this.idGenerator = idGenerator;
        this.validator = validator;
        this.mapper = mapper;
        this.events = events;
    }

    // ---------- Lecture ----------

    public Optional<ProductDto> findByProductId(int productId) {
        return repository.findByProductId(productId).map(mapper::toDto);
    }

    public ProductPageDto search(ProductFilterInput filter, int limit, int offset) {
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIMIT));
        int safeOffset = Math.max(0, offset);

        String text = filter == null ? null : filter.search();
        String category = filter == null ? null : filter.category();
        ProductStatus status = (filter == null || filter.status() == null)
                ? ProductStatus.ACTIVE
                : filter.status();
        String dbStatus = ProductMapper.toDbStatus(status);

        var items = searchRepository.search(text, category, dbStatus, safeLimit, safeOffset)
                .stream().map(mapper::toDto).toList();
        int total = (int) searchRepository.count(text, category, dbStatus);
        return new ProductPageDto(items, total);
    }

    // ---------- Création ----------

    public ProductDto create(CreateProductInput input) {
        // 1. Vérifier AVANT de consommer un numéro de produit
        validator.requireBarcode(input.barcode());
        validator.requireName(input.name());
        validator.requireCategory(input.category());
        validator.requirePrice(input.priceCents());

        // 2. Construire le document
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS); // MongoDB stocke à la milliseconde
        ProductEntity product = new ProductEntity();
        product.setProductId(idGenerator.next());
        product.setBarcode(input.barcode());
        product.setName(input.name().trim());
        product.setBrand(input.brand());
        product.setCategory(input.category());
        product.setSubcategory(input.subcategory());
        product.setPriceCents(input.priceCents());
        product.setCurrency("EUR");
        product.setStatus(ProductMapper.toDbStatus(ProductStatus.ACTIVE));
        product.setImageUrl(input.imageUrl());
        product.setAttributes(input.attributes() == null ? new HashMap<>() : input.attributes());
        product.setCreatedAt(now);
        product.setUpdatedAt(now);

        // 3. Enregistrer (un code-barres en double -> DuplicateKeyException -> CONFLICT)
        ProductEntity saved = repository.save(product);

        // Étape 6 : publier l'événement product_created dans Kafka
        events.productCreated(saved);
        return mapper.toDto(saved);
    }

        // ---------- Modification ----------

    public ProductDto update(int productId, UpdateProductInput input) {
        ProductEntity product = getOrThrow(productId);
        int oldPriceCents = product.getPriceCents();

        // Seuls les champs envoyés sont modifiés, et chacun est validé
        if (input.name() != null) {
            validator.requireName(input.name());
            product.setName(input.name().trim());
        }
        if (input.brand() != null) {
            product.setBrand(input.brand());
        }
        if (input.category() != null) {
            validator.requireCategory(input.category());
            product.setCategory(input.category());
        }
        if (input.subcategory() != null) {
            product.setSubcategory(input.subcategory());
        }
        boolean priceChanged = false;
        if (input.priceCents() != null) {
            validator.requirePrice(input.priceCents());
            priceChanged = !input.priceCents().equals(product.getPriceCents());
            product.setPriceCents(input.priceCents());
        }
        if (input.imageUrl() != null) {
            product.setImageUrl(input.imageUrl());
        }
        if (input.attributes() != null) {
            product.setAttributes(input.attributes());
        }
        product.setUpdatedAt(Instant.now().truncatedTo(ChronoUnit.MILLIS));

        ProductEntity saved = repository.save(product);
        // Étape 6 : publier product_updated, et product_price_updated si priceChanged
        events.productUpdated(saved);
        if (priceChanged) {
            events.productPriceUpdated(saved, oldPriceCents);
        }
        return mapper.toDto(saved);
    }

    // ---------- Archivage ----------

    /** Un produit archivé n'est plus vendu mais reste lisible (anciennes commandes). */
    public ProductDto archive(int productId) {
        ProductEntity product = getOrThrow(productId);
        product.setStatus(ProductMapper.toDbStatus(ProductStatus.INACTIVE));
        product.setUpdatedAt(Instant.now().truncatedTo(ChronoUnit.MILLIS));
        ProductEntity saved = repository.save(product);
        // Étape 6 : publier product_updated
        events.productUpdated(saved);
        return mapper.toDto(saved);
    }

    // ---------- Suppression ----------

    /**
     * Suppression définitive. Garde-fou : il faut d'abord archiver le produit.
     * Étape 6 : refuser aussi un produit déjà commandé (écoute de order_created).
     */
    public boolean delete(int productId) {
        ProductEntity product = getOrThrow(productId);
        if (ProductMapper.toStatus(product.getStatus()) == ProductStatus.ACTIVE) {
            throw new CatalogException(ErrorCode.CONFLICT,
                    "Archivez le produit " + productId + " avant de le supprimer");
        }
        repository.delete(product);
        return true;
    }

    // ---------- Outil commun ----------

    private ProductEntity getOrThrow(int productId) {
        return repository.findByProductId(productId)
                .orElseThrow(() -> new CatalogException(ErrorCode.NOT_FOUND,
                        "Produit " + productId + " introuvable"));
    }
}