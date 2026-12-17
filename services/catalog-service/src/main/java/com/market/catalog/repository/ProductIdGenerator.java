package com.market.catalog.repository;

import org.bson.Document;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Repository;

@Repository
public class ProductIdGenerator {

    private final MongoTemplate mongo;

    public ProductIdGenerator(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    /** Renvoie le prochain product_id (501, 502, ...). Opération atomique. */
    public int next() {
        Query query = Query.query(Criteria.where("_id").is("product_id"));
        Update update = new Update().inc("seq", 1);
        Document counter = mongo.findAndModify(query, update,
                FindAndModifyOptions.options().returnNew(true).upsert(true),
                Document.class, "counters");
        return ((Number) counter.get("seq")).intValue();
    }
}