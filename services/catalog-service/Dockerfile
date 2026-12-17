# Étape 1 : compiler avec Maven
FROM maven:3.9-eclipse-temurin-25 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src src
RUN mvn -B -q package -DskipTests

# Étape 2 : image légère, sans compilateur et sans compte root
FROM eclipse-temurin:25-jre-jammy
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 market
WORKDIR /app
COPY --from=build /app/target/*.jar app.jar
USER market
EXPOSE 8000
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70", "-XX:+UseSerialGC", "-jar", "app.jar"]
