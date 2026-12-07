# Versioned API contracts

This directory is the source of truth for public, gateway-routed API contracts:

- `openapi/auth-v1.yaml`: Auth REST API and the public JWKS endpoint.
- `openapi/payments-v1.yaml`: Payment REST API.
- `graphql/catalog-v1.graphql`: Strawberry Catalog schema served at `/v1/graphql`.
- `events/*.schema.json`: strict v1 Kafka event envelopes and payloads.

## Versioning

Public REST routes use `/v1`; `GET /.well-known/jwks.json` is the standard
versionless exception. Catalog uses GraphQL at `/v1/graphql`. GraphQL clients
select only the fields they need. Do not publish a second, unversioned public
route when adding or changing an operation.

The current repository has no OpenAPI files for Orders, Inventory or Dashboard,
and no Dashboard service. Their gateway paths are documented as policy:
`/v1/orders`, `/v1/inventory` and, when implemented, `/v1/dashboard`. The Orders
and Inventory containers currently keep their legacy internal `/api/...` route
handlers; Traefik rewrites the versioned public paths to those internal paths.
Do not treat these legacy upstream paths as public contracts.

## Service-call matrix

| Caller | Catalog | Inventory | Payments | Auth |
|---|---:|---:|---:|---:|
| `orders-service` with `service_account` | Allowed | Allowed | Allowed | Login/refresh only |
| `auth-service` | Forbidden | Forbidden | Forbidden | Own identity data only |
| `payment-service` | Forbidden | Forbidden | N/A | Public JWKS retrieval only |
| Gateway | Routes client requests | Routes client requests | Routes client requests | Forwards authentication |

Auth owns user, role and token data in schema `auth`; it is not part of the
business workflow. Payment owns schema `payments` and makes no business-service
calls. Service database roles must not have grants on other domain schemas.
Kafka events are emitted from each service's transactional outbox and must not
contain credentials, tokens, private keys or payment-card data.

The intended edge-security policy is local RS256 verification using the JWKS
document at `/.well-known/jwks.json`, with the `service_account` role on
Orders-to-Payment calls. The current Compose Traefik configuration is a router,
not a JWT-verification plugin; Payment independently validates bearer tokens.
Deployments must not claim edge JWT validation until a local-verification
middleware is configured and tested.

## Correlation and security

Contracts use `BearerAuth` for protected operations. Access tokens are RS256
signed and contain `sub`, `roles`, `iat` and `exp`; personal information is
excluded. `X-Request-ID` is a UUIDv4 correlation identifier. Auth generates one
when omitted; Payment creation requires one. The response echoes the effective
identifier.

Payment's `Idempotency-Key` is a UUIDv4. Identical retries return the stored
result without a second event. Reusing the key with a different order, amount
or currency is a `409 IDEMPOTENCY_CONFLICT`.

## Validation

Run the global validator from the repository root in PowerShell:

```powershell
.\contracts\validate-contracts.ps1
```

The validator runs Redocly lint, checks gateway path versioning and event-schema
JSON syntax, then runs the two Maven test suites. The Testcontainers integration
tests validate emitted Kafka messages against the event JSON Schemas.

The `main` branch used for this work had no pre-existing neighboring
OpenAPI/GraphQL contract directory. New Orders, Inventory and Dashboard
contracts must be added and linted before those APIs are considered published.
