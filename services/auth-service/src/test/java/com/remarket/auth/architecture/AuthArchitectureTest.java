package com.remarket.auth.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.importer.ClassFileImporter;
import org.junit.jupiter.api.Test;

class AuthArchitectureTest {
    @Test
    void authenticationDoesNotDependOnOtherBusinessServices() {
        var classes = new ClassFileImporter().importPackages("com.remarket.auth");
        noClasses().should().dependOnClassesThat()
                .resideInAnyPackage(
                        "com.remarket.payment..",
                        "com.remarket.order..",
                        "com.remarket.inventory..",
                        "com.remarket.catalog..")
                .allowEmptyShould(true)
                .check(classes);
    }

}
