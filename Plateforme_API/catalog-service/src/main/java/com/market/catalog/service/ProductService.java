package com.market.catalog.service;

import com.market.catalog.dto.ProductDto;
import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.dto.ProductPageDto;
import com.market.catalog.dto.ProductStatus;
import com.market.catalog.mapper.ProductMapper;
import com.market.catalog.repository.ProductRepository;
import com.market.catalog.repository.ProductSearchRepository;
import java.util.Optional;
import org.springframework.stereotype.Service;

@Service
public class ProductService {

    private static final int MAX_LIMIT = 100;

    private final ProductRepository repository;
    private final ProductSearchRepository searchRepository;
    private final ProductMapper mapper;

    public ProductService(ProductRepository repository,
                          ProductSearchRepository searchRepository,
                          ProductMapper mapper) {
        this.repository = repository;
        this.searchRepository = searchRepository;
        this.mapper = mapper;
    }

    public Optional<ProductDto> findByProductId(int productId) {
        return repository.findByProductId(productId).map(mapper::toDto);
    }

    public ProductPageDto search(ProductFilterInput filter, int limit, int offset) {
        // Bornes du contrat : limit entre 1 et 100, offset >= 0
        // (à l'étape 4, une valeur hors bornes renverra VALIDATION_ERROR)
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIMIT));
        int safeOffset = Math.max(0, offset);

        String text = filter == null ? null : filter.search();
        String category = filter == null ? null : filter.category();
        ProductStatus status = (filter == null || filter.status() == null)
                ? ProductStatus.ACTIVE                       // par défaut : produits vendables
                : filter.status();
        String dbStatus = ProductMapper.toDbStatus(status);

        var items = searchRepository.search(text, category, dbStatus, safeLimit, safeOffset)
                .stream().map(mapper::toDto).toList();
        int total = (int) searchRepository.count(text, category, dbStatus);
        return new ProductPageDto(items, total);
    }
}