package com.market.catalog.repository;

import com.market.catalog.entity.ProductEntity;
import java.util.List;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.TextCriteria;
import org.springframework.data.mongodb.core.query.TextQuery;
import org.springframework.stereotype.Repository;

@Repository
public class ProductSearchRepository {

    private final MongoTemplate mongo;

    public ProductSearchRepository(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    public List<ProductEntity> search(String text, String category, String status, int limit, int offset) {
        Query query = buildQuery(text, category, status);
        if (text == null || text.isBlank()) {
            query.with(Sort.by("productId"));   // ordre stable pour la pagination
        }
        query.skip(offset).limit(limit);
        return mongo.find(query, ProductEntity.class);
    }

    public long count(String text, String category, String status) {
        return mongo.count(buildQuery(text, category, status), ProductEntity.class);
    }

    private Query buildQuery(String text, String category, String status) {
        // Recherche plein texte : utilise l'index texte (nom + marque) créé par mongo_init.js
        Query query = (text != null && !text.isBlank())
                ? TextQuery.queryText(TextCriteria.forDefaultLanguage().matching(text))
                : new Query();
        query.addCriteria(Criteria.where("status").is(status));
        if (category != null && !category.isBlank()) {
            query.addCriteria(Criteria.where("category").is(category));
        }
        return query;
    }
}