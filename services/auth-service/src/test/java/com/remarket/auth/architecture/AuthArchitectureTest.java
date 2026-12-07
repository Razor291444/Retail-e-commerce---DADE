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
                .check(classes);
        noClasses().that().haveSimpleNameNotContaining("HttpOtpSender")
                .should().dependOnClassesThat()
                .resideInAnyPackage(
                        "org.springframework.web.client..",
                        "org.springframework.web.reactive.function.client..",
                        "java.net.http..",
                        "org.apache.hc.client5..",
                        "okhttp3..")
                .check(classes);
    }

}
