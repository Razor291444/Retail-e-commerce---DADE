package com.market.catalog.repository;

import com.market.catalog.dto.ProductFilterInput;
import com.market.catalog.entity.ProductEntity;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.TextCriteria;
import org.springframework.data.mongodb.core.query.TextQuery;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Repository;

@Repository
public class ProductSearchRepository {

    private static final Pattern BARCODE = Pattern.compile("^[0-9]{8,14}$");

    private final MongoTemplate mongo;

    public ProductSearchRepository(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    public record Page(List<ProductEntity> items, long total) {
    }

    /** Recherche par code-barres exact, sinon plein texte, sinon début de mot (« choco »). */
    public Page search(ProductFilterInput filter, String dbStatus, int limit, int offset) {
        String text = filter == null || filter.search() == null ? "" : filter.search().trim();
        if (text.isEmpty()) {
            return page(new Query().with(Sort.by("productId")), filter, dbStatus, limit, offset);
        }
        if (BARCODE.matcher(text).matches()) {
            return page(Query.query(Criteria.where("barcode").is(text)), filter, dbStatus, limit, offset);
        }
        Page fullText = page(TextQuery.queryText(TextCriteria.forDefaultLanguage().matching(text)).sortByScore(),
                filter, dbStatus, limit, offset);
        return fullText.total() > 0 ? fullText
                : page(Query.query(Criteria.where("name").regex("\\b" + Pattern.quote(text), "i")).with(Sort.by("productId")),
                        filter, dbStatus, limit, offset);
    }

    private Page page(Query query, ProductFilterInput filter, String dbStatus, int limit, int offset) {
        boolean byIds = filter != null && filter.productIds() != null;
        if (byIds) {
            query.addCriteria(Criteria.where("productId").in(filter.productIds()));
        }
        // Les anciennes commandes doivent pouvoir afficher un produit archivé.
        if (!byIds || filter.status() != null) {
            query.addCriteria(Criteria.where("status").is(dbStatus));
        }
        if (filter != null && filter.category() != null && !filter.category().isBlank()) {
            query.addCriteria(Criteria.where("category").is(filter.category()));
        }
        long total = mongo.count(Query.of(query).limit(-1).skip(-1), ProductEntity.class);
        return new Page(mongo.find(query.skip(offset).limit(limit), ProductEntity.class), total);
    }

    public List<String> categories() {
        return mongo.findDistinct(Query.query(Criteria.where("status").is("active")), "category", ProductEntity.class, String.class)
                .stream().sorted().toList();
    }

    /** Un produit commandé ne pourra plus être supprimé, seulement archivé. */
    public void markOrdered(Collection<Integer> productIds) {
        mongo.updateMulti(Query.query(Criteria.where("productId").in(productIds).and("ordered").ne(true)),
                Update.update("ordered", true), ProductEntity.class);
    }

    public List<ProductEntity> pendingSince(Instant before) {
        return mongo.find(Query.query(Criteria.where("status").is("pending").and("updatedAt").lt(before)).limit(20), ProductEntity.class);
    }
}
