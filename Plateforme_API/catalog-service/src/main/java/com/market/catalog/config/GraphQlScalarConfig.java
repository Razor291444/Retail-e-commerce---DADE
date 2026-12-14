package com.market.catalog.config;

import graphql.scalars.ExtendedScalars;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.graphql.execution.RuntimeWiringConfigurer;

/** Relie les scalaires du contrat (JSON, DateTime) à leur implémentation. */
@Configuration
public class GraphQlScalarConfig {

    @Bean
    public RuntimeWiringConfigurer scalarWiring() {
        return wiring -> wiring
                .scalar(ExtendedScalars.Json)
                .scalar(ExtendedScalars.DateTime);
    }
}