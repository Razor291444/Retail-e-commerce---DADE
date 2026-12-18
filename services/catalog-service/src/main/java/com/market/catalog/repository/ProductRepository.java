package com.market.catalog.repository;

import com.market.catalog.entity.ProductEntity;
import java.util.Optional;
import org.springframework.data.mongodb.repository.MongoRepository;

public interface ProductRepository extends MongoRepository<ProductEntity, String> {

    /** Spring écrit la requête tout seul à partir du nom de la méthode. */
    Optional<ProductEntity> findByProductId(Integer productId);
}