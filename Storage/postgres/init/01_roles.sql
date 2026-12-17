-- Un rôle SQL par service. Les mots de passe viennent du fichier .env, jamais du dépôt.
SET client_min_messages = warning;

SELECT format('CREATE ROLE %I LOGIN', name)
FROM (VALUES ('orders_svc'), ('inventory_svc'), ('payments_svc'), ('auth_svc'), ('analytics_svc'), ('lake_svc')) AS r(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r.name)
\gexec

SELECT format('ALTER ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', name, password)
FROM (VALUES
    ('orders_svc', :'orders_pw'), ('inventory_svc', :'inventory_pw'), ('payments_svc', :'payments_pw'),
    ('auth_svc', :'auth_pw'), ('analytics_svc', :'analytics_pw'), ('lake_svc', :'lake_pw')
) AS r(name, password)
\gexec

-- Bulkhead côté base : un service en panne ne peut pas prendre toutes les connexions.
ALTER ROLE orders_svc    CONNECTION LIMIT 40;
ALTER ROLE inventory_svc CONNECTION LIMIT 40;
ALTER ROLE payments_svc  CONNECTION LIMIT 20;
ALTER ROLE auth_svc      CONNECTION LIMIT 20;
ALTER ROLE analytics_svc CONNECTION LIMIT 40;
ALTER ROLE lake_svc      CONNECTION LIMIT 15;

CREATE SCHEMA IF NOT EXISTS orders;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS lake;
-- Auth et Paiement créent eux-mêmes leurs tables avec Flyway : ils possèdent leur schéma.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS payments;
ALTER SCHEMA auth OWNER TO auth_svc;
ALTER SCHEMA payments OWNER TO payments_svc;
