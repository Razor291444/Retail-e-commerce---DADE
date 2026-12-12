package com.market.catalog.repository;

import java.util.List;
import org.springframework.data.mongodb.repository.MongoRepository;

import com.market.catalog.entity.OutboxEventEntity;

public interface OutboxRepository extends MongoRepository<OutboxEventEntity, String> {

    /** Les 50 plus anciens événements pas encore publiés, dans l'ordre. */
    List<OutboxEventEntity> findTop50ByPublishedAtIsNullOrderByCreatedAtAsc();
} 
