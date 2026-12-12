package com.remarket.payment.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.importer.ClassFileImporter;
import org.junit.jupiter.api.Test;

class PaymentArchitectureTest {
    @Test
    void paymentDoesNotDependOnOtherBusinessServicesOrHttpClients() {
        var classes = new ClassFileImporter().importPackages("com.remarket.payment");
        noClasses().should().dependOnClassesThat()
                .resideInAnyPackage(
                        "com.remarket.auth..",
                        "com.remarket.order..",
                        "com.remarket.inventory..",
                        "com.remarket.catalog..",
                        "org.springframework.web.client..",
                        "java.net.http..")
                .allowEmptyShould(true)
                .check(classes);
    }
}
