\set ON_ERROR_STOP on

SELECT format(
    'CREATE ROLE auth_svc LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'auth_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auth_svc')
\gexec
SELECT format(
    'ALTER ROLE auth_svc LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'auth_pw')
\gexec

SELECT format(
    'CREATE ROLE payments_svc LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'payments_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payments_svc')
\gexec
SELECT format(
    'ALTER ROLE payments_svc LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'payments_pw')
\gexec

REVOKE ALL ON DATABASE "dbMarketplace" FROM PUBLIC;
GRANT CONNECT ON DATABASE "dbMarketplace" TO auth_svc, payments_svc;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS auth;
ALTER SCHEMA auth OWNER TO auth_svc;
GRANT USAGE, CREATE ON SCHEMA auth TO auth_svc;
ALTER ROLE auth_svc SET search_path = auth;

CREATE SCHEMA IF NOT EXISTS payments;
ALTER SCHEMA payments OWNER TO payments_svc;
GRANT USAGE, CREATE ON SCHEMA payments TO payments_svc;
ALTER ROLE payments_svc SET search_path = payments;
REVOKE ALL ON SCHEMA payments FROM auth_svc;
REVOKE ALL ON SCHEMA auth FROM payments_svc;
