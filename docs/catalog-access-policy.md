# Catalogue Access Policy

## Data ownership

Taans remains the source of truth for products and categories.
Knowledge Service uses approved read-only HTTP contracts.

Direct access to the Taans MongoDB database is not permitted.

## Approved catalogue endpoints

- GET /api/v1/products
- GET /api/v1/categories

The product detail endpoint is not approved for ingestion until its
active/deleted filtering and field projection have been reviewed.

## Authentication boundaries

Catalogue clients must not forward user access tokens or refresh tokens.
Authentication validation and catalogue retrieval are separate integrations.

Only explicitly allowlisted catalogue fields may enter Knowledge Service.

## Background access

Local development and test workers may access loopback catalogue endpoints.

Production background catalogue synchronization remains disabled until
a trusted access mechanism and rate-limit policy have been reviewed.

Future background workers must use createBackgroundCatalogIntegration.

## Rate limits and reliability

HTTP 429 responses fail the current scan.

Retry-After metadata is preserved when provided.

A missing Retry-After value must not be interpreted as permission to
retry immediately.

Automatic background retries will be implemented in a later event
processing phase with bounded attempts, backoff and dead-letter handling.

Incomplete scans must never cause unseen products to be treated as deleted.

## Verification evidence

- Local product scan: 28 products across 2 pages.
- Local category retrieval: 10 categories.
- Product DTO mapping and confidential field exclusion verified.
- Production catalogue requests returned HTTP 429.
- Production Retry-After metadata was unavailable.

Production catalogue availability and trusted worker access remain
open deployment requirements.
