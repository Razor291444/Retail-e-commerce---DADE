package com.market.catalog;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@Import(TestcontainersConfiguration.class)
@SpringBootTest(properties = {"catalog.outbox.relay-enabled=false", "catalog.stock-saga.enabled=false"})
class CatalogServiceApplicationTests {

	@Test
	void contextLoads() {
	}

}
