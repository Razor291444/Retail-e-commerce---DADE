package com.market.catalog.service;

import com.market.catalog.dto.CreateProductInput;
import com.market.catalog.dto.InitialStockInput;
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
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import com.market.catalog.dto.UpdateProductInput;
import com.market.catalog.exception.CatalogException;
import com.market.catalog.exception.ErrorCode;
import com.market.catalog.event.CatalogEventWriter;

@Service
public class ProductService {

    private static final int MAX_LIMIT = 100;
    private static final Logger log = LoggerFactory.getLogger(ProductService.class);

    private final ProductRepository repository;
    private final ProductSearchRepository searchRepository;
    private final ProductIdGenerator idGenerator;
    private final ProductValidator validator;
    private final ProductMapper mapper;
    private final CatalogEventWriter events;
    private final boolean stockSaga;

    public ProductService(ProductRepository repository,
                          ProductSearchRepository searchRepository,
                          ProductIdGenerator idGenerator,
                          ProductValidator validator,
                          ProductMapper mapper,
                          CatalogEventWriter events,
                          @Value("${catalog.stock-saga.enabled:true}") boolean stockSaga) {
        this.repository = repository;
        this.searchRepository = searchRepository;
        this.idGenerator = idGenerator;
        this.validator = validator;
        this.mapper = mapper;
        this.events = events;
        this.stockSaga = stockSaga;
    }

    // ---------- Lecture ----------

    public Optional<ProductDto> findByProductId(int productId) {
        return repository.findByProductId(productId).map(mapper::toDto);
    }

    public ProductPageDto search(ProductFilterInput filter, int limit, int offset) {
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIMIT));
        int safeOffset = Math.max(0, offset);

        ProductStatus status = (filter == null || filter.status() == null)
                ? ProductStatus.ACTIVE
                : filter.status();
        var page = searchRepository.search(filter, ProductMapper.toDbStatus(status), safeLimit, safeOffset);
        return new ProductPageDto(page.items().stream().map(mapper::toDto).toList(), (int) page.total());
    }

    public List<String> categories() {
        return searchRepository.categories();
    }

    // ---------- Création ----------

    public ProductDto create(CreateProductInput input) {
        // 1. Vérifier AVANT de consommer un numéro de produit
        validator.requireBarcode(input.barcode());
        validator.requireName(input.name());
        validator.requireCategory(input.category());
        validator.requirePrice(input.priceCents());
        validator.requireStock(input.initialStock());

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
        // Le produit n'est vendable qu'une fois sa ligne de stock créée (saga avec le service Stock).
        product.setStatus(ProductMapper.toDbStatus(stockSaga ? ProductStatus.PENDING : ProductStatus.ACTIVE));
        product.setInitialStock(initialStock(input));
        product.setImageUrl(input.imageUrl());
        product.setAttributes(input.attributes() == null ? new HashMap<>() : input.attributes());
        product.setCreatedAt(now);
        product.setUpdatedAt(now);

        // 3. Enregistrer (un code-barres en double -> DuplicateKeyException -> CONFLICT)
        ProductEntity saved = repository.save(product);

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
        events.productUpdated(saved);
        if (priceChanged) {
            events.productPriceUpdated(saved, oldPriceCents);
        }
        return mapper.toDto(saved);
    }

    // ---------- Archivage ----------

    /** Un produit archivé n'est plus vendu mais reste lisible (anciennes commandes). */
    public ProductDto archive(int productId) {
        return changeStatus(getOrThrow(productId), ProductStatus.INACTIVE);
    }

    /** Remet en vente un produit archivé. */
    public ProductDto restore(int productId) {
        ProductEntity product = getOrThrow(productId);
        if (ProductMapper.toStatus(product.getStatus()) != ProductStatus.INACTIVE) {
            throw new CatalogException(ErrorCode.CONFLICT, "Ce produit n'est pas archivé");
        }
        return changeStatus(product, ProductStatus.ACTIVE);
    }

    private ProductDto changeStatus(ProductEntity product, ProductStatus status) {
        product.setStatus(ProductMapper.toDbStatus(status));
        product.setUpdatedAt(Instant.now().truncatedTo(ChronoUnit.MILLIS));
        ProductEntity saved = repository.save(product);
        events.productUpdated(saved);
        return mapper.toDto(saved);
    }

    // ---------- Saga avec le service Stock ----------

    public void activate(int productId) {
        repository.findByProductId(productId)
                .filter(p -> ProductMapper.toStatus(p.getStatus()) == ProductStatus.PENDING)
                .ifPresent(p -> changeStatus(p, ProductStatus.ACTIVE));
    }

    /** Compensation : la ligne de stock n'a pas pu être créée, le produit est annulé. */
    public void cancelCreation(int productId, String reason) {
        repository.findByProductId(productId)
                .filter(p -> ProductMapper.toStatus(p.getStatus()) == ProductStatus.PENDING)
                .ifPresent(p -> {
                    log.warn("Création du produit {} annulée : {}", productId, reason);
                    repository.delete(p);
                });
    }

    public void markOrdered(List<Integer> productIds) {
        if (!productIds.isEmpty()) {
            searchRepository.markOrdered(productIds);
        }
    }

    public void retryPendingCreations() {
        for (ProductEntity product : searchRepository.pendingSince(Instant.now().minusSeconds(60))) {
            product.setUpdatedAt(Instant.now().truncatedTo(ChronoUnit.MILLIS));
            events.productCreated(repository.save(product));
        }
    }

    private static Map<String, Object> initialStock(CreateProductInput input) {
        Map<String, Object> stock = new HashMap<>();
        InitialStockInput initial = input.initialStock();
        stock.put("quantity", initial == null || initial.quantity() == null ? 0 : initial.quantity());
        if (initial != null && initial.warehouseId() != null) {
            stock.put("warehouse_id", initial.warehouseId());
        }
        if (initial != null && initial.reorderThreshold() != null) {
            stock.put("reorder_threshold", initial.reorderThreshold());
        }
        return stock;
    }

    // ---------- Suppression ----------

    /**
     * Suppression définitive. Garde-fou : il faut d'abord archiver le produit.
     * Un produit déjà commandé reste archivé : les anciennes commandes en ont besoin.
     */
    public boolean delete(int productId) {
        ProductEntity product = getOrThrow(productId);
        if (ProductMapper.toStatus(product.getStatus()) == ProductStatus.ACTIVE) {
            throw new CatalogException(ErrorCode.CONFLICT,
                    "Archivez le produit " + productId + " avant de le supprimer");
        }
        if (product.isOrdered()) {
            throw new CatalogException(ErrorCode.CONFLICT,
                    "Ce produit a déjà été commandé : il reste archivé, il ne peut pas être supprimé");
        }
        repository.delete(product);
        events.productDeleted(product);
        return true;
    }

    // ---------- Outil commun ----------

    private ProductEntity getOrThrow(int productId) {
        return repository.findByProductId(productId)
                .orElseThrow(() -> new CatalogException(ErrorCode.NOT_FOUND,
                        "Produit " + productId + " introuvable"));
    }
}
