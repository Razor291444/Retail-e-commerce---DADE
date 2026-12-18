package com.market.catalog;

import static org.assertj.core.api.Assertions.assertThat;

import com.mongodb.client.MongoCollection;
import com.mongodb.client.model.IndexOptions;
import com.mongodb.client.model.Indexes;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.graphql.ExecutionGraphQlService;
import org.springframework.graphql.test.tester.ExecutionGraphQlServiceTester;
import org.springframework.graphql.test.tester.GraphQlTester;
import org.springframework.security.test.context.support.WithMockUser;
import com.market.catalog.entity.OutboxEventEntity;
import com.market.catalog.service.ProductService;
import java.util.List;

/**
 * Teste le parcours complet : requête GraphQL -> controller -> service -> MongoDB (réel, dans Docker).
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(properties = {"catalog.outbox.relay-enabled=false", "catalog.stock-saga.enabled=false"})
@WithMockUser(roles = "CATALOG_MANAGER")
class ProductGraphQlIntegrationTest {

    private static final String CREATE = """
            mutation($barcode: String!, $name: String!, $price: Int!) {
              createProduct(input: { barcode: $barcode, name: $name, category: "test", priceCents: $price }) {
                productId
                status
              }
            }
            """;

    @Autowired
    private ExecutionGraphQlService graphQlService;

    @Autowired
    private MongoTemplate mongo;

    @Autowired
    private ProductService products;

    private GraphQlTester graphQl;

    @BeforeEach
    void setUp() {
        // Base vide à chaque test, avec les index de mongo_init.js utiles aux tests
        mongo.dropCollection("catalog");
        mongo.dropCollection("counters");
        mongo.dropCollection("outbox");
        MongoCollection<Document> catalog = mongo.createCollection("catalog");
        catalog.createIndex(Indexes.ascending("barcode"), new IndexOptions().unique(true));
        catalog.createIndex(Indexes.text("name"));
        graphQl = ExecutionGraphQlServiceTester.create(graphQlService);
    }

    private Integer create(String barcode, String name, int price) {
        return graphQl.document(CREATE)
                .variable("barcode", barcode).variable("name", name).variable("price", price)
                .execute()
                .path("createProduct.productId").entity(Integer.class).get();
    }

    @Test
    void createThenReadProduct() {
        Integer id = create("1234567890123", "Chocolat noir 100 g", 249);

        graphQl.document("{ product(productId: " + id + ") { name priceCents status } }")
                .execute()
                .path("product.name").entity(String.class).isEqualTo("Chocolat noir 100 g")
                .path("product.priceCents").entity(Integer.class).isEqualTo(249)
                .path("product.status").entity(String.class).isEqualTo("ACTIVE");
    }

    @Test
    @WithMockUser(roles = "ANALYST")
    void analystCanReadButNotWrite() {
        graphQl.document("{ products { totalCount } }").execute().path("products.totalCount").entity(Integer.class).isEqualTo(0);
        graphQl.document(CREATE)
                .variable("barcode", "1234567890123").variable("name", "X").variable("price", 5)
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "FORBIDDEN".equals(e.getExtensions().get("code"))));
        assertThat(mongo.getCollection("catalog").countDocuments()).isZero();
    }

    @Test
    void orderedProductCannotBeDeleted() {
        Integer id = create("1234567890123", "Produit commandé", 100);
        products.markOrdered(List.of(id));
        products.archive(id);
        graphQl.document("mutation { deleteProduct(productId: " + id + ") }")
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "CONFLICT".equals(e.getExtensions().get("code"))));
    }

    @Test
    void failedStockCancelsThePendingProduct() {
        Integer id = create("1234567890123", "Produit en attente", 100);
        mongo.getCollection("catalog").updateOne(new Document("product_id", id),
                new Document("$set", new Document("status", "pending")));
        products.cancelCreation(id, "Entrepôt plein");
        assertThat(products.findByProductId(id)).isEmpty();
    }

    @Test
    void barcodeAndPartialNameAreSearchable() {
        create("1234567890123", "Chocolat noir", 100);
        for (String text : List.of("1234567890123", "choco")) {
            graphQl.document("{ products(filter: { search: \"" + text + "\" }) { totalCount } }")
                    .execute().path("products.totalCount").entity(Integer.class).isEqualTo(1);
        }
    }

    @Test
    void negativePriceIsRejected() {
        graphQl.document(CREATE)
                .variable("barcode", "1234567890123").variable("name", "X").variable("price", -5)
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "VALIDATION_ERROR".equals(e.getExtensions().get("code"))));
    }

    @Test
    void duplicateBarcodeIsAConflict() {
        create("1234567890123", "Premier", 100);

        graphQl.document(CREATE)
                .variable("barcode", "1234567890123").variable("name", "Doublon").variable("price", 100)
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "CONFLICT".equals(e.getExtensions().get("code"))));
    }

    @Test
    void updatingUnknownProductIsNotFound() {
        graphQl.document("mutation { updateProduct(productId: 99999, input: { name: \"X\" }) { productId } }")
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "NOT_FOUND".equals(e.getExtensions().get("code"))));
    }

    @Test
    void updatePriceChangesOnlyThePrice() {
        Integer id = create("1234567890123", "Lait 1 L", 100);

        graphQl.document("mutation { updateProduct(productId: " + id + ", input: { priceCents: 150 }) { name priceCents } }")
                .execute()
                .path("updateProduct.priceCents").entity(Integer.class).isEqualTo(150)
                .path("updateProduct.name").entity(String.class).isEqualTo("Lait 1 L");
    }

    @Test
    void productMustBeArchivedBeforeDeletion() {
        Integer id = create("1234567890123", "Produit à supprimer", 100);

        // 1. Actif : suppression refusée
        graphQl.document("mutation { deleteProduct(productId: " + id + ") }")
                .execute()
                .errors().satisfy(errors -> assertThat(errors)
                        .anyMatch(e -> "CONFLICT".equals(e.getExtensions().get("code"))));

        // 2. Archivage
        graphQl.document("mutation { archiveProduct(productId: " + id + ") { status } }")
                .execute()
                .path("archiveProduct.status").entity(String.class).isEqualTo("INACTIVE");

        // 3. Suppression acceptée, puis le produit n'existe plus
        graphQl.document("mutation { deleteProduct(productId: " + id + ") }")
                .execute()
                .path("deleteProduct").entity(Boolean.class).isEqualTo(true);

        graphQl.document("{ product(productId: " + id + ") { productId } }")
                .execute()
                .path("product").valueIsNull();
    }

    @Test
    void textSearchFindsProductsByName() {
        create("1111111111111", "Chocolat au lait", 199);
        create("2222222222222", "Jus d'orange", 299);

        graphQl.document("{ products(filter: { search: \"chocolat\" }) { totalCount items { name } } }")
                .execute()
                .path("products.totalCount").entity(Integer.class).isEqualTo(1)
                .path("products.items[0].name").entity(String.class).isEqualTo("Chocolat au lait");
    }

        @Test
    void eachBusinessChangeWritesItsEvent() {
        Integer id = create("1234567890123", "Beurre 250 g", 300);
        graphQl.document("mutation { updateProduct(productId: " + id + ", input: { priceCents: 350 }) { priceCents } }")
                .execute().path("updateProduct.priceCents").entity(Integer.class).isEqualTo(350);
        graphQl.document("mutation { archiveProduct(productId: " + id + ") { status } }")
                .execute().path("archiveProduct.status").entity(String.class).isEqualTo("INACTIVE");

        List<OutboxEventEntity> events = mongo.findAll(OutboxEventEntity.class);

        // création + modification du prix (2 événements) + archivage
        assertThat(events).extracting(OutboxEventEntity::getEventType).containsExactlyInAnyOrder(
                "product_created", "product_updated", "product_price_updated", "product_updated");
        // tous conformes au contrat, avec product_id comme clé, en attente d'envoi
        assertThat(events).allSatisfy(e -> {
            assertThat(e.getTopic()).isEqualTo("catalog-events");
            assertThat(e.getPartitionKey()).isEqualTo(String.valueOf(id));
            assertThat(e.getPublishedAt()).isNull();
            assertThat(e.getPayload()).contains("\"event_version\": 1", "\"source\": \"catalog-service\"");
        });
        // l'ancien et le nouveau prix sont transmis
        assertThat(events).filteredOn(e -> e.getEventType().equals("product_price_updated"))
                .singleElement().extracting(OutboxEventEntity::getPayload).asString()
                .contains("\"old_price_cents\": 300", "\"new_price_cents\": 350");
    }
}
