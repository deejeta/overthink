# Pack: backend (HTTP APIs and servers: Express, Fastify, Hono, Nest, FastAPI, Flask, Django)

## Running and testing

- Never start the server in the foreground; it never exits. Test through the
  framework's in-process client: supertest (Express), `app.inject` (Fastify),
  `app.request` (Hono), `TestClient` (FastAPI/Starlette), `app.test_client()`
  (Flask), Django's test `Client`.
- Each endpoint you add or change gets tests for success, bad input, missing
  auth and someone else's resource.

## Boundaries

- Validate every input at the edge (body, params, query, headers) with a
  schema (zod/valibot, pydantic, DRF serializers). Reject unknown fields where
  it matters. Return 400/422 with per-field errors in one consistent shape.
- Status codes mean things: 201 created, 204 no content, 400/422 bad input,
  401 not logged in, 403 logged in but not allowed, 404, 409 conflict. Never
  200 with an error inside.
- Read config from the environment once at startup and validate it; fail fast
  with a clear message if something is missing. No defaults for secrets.

## Correctness

- Async errors must reach the error handler. Express 4 does not catch rejected
  promises (wrap handlers or upgrade); Express 5 does. Never leave a promise
  without `await` or `.catch`.
- Node: don't block the event loop in a handler (sync `fs`, sync crypto, big
  loops). Python async: don't call blocking libraries inside `async def`.
- Every outbound call (HTTP, DB, queue) has a timeout and handles failure.
- Lists are paginated with a maximum page size; no unbounded queries.
- Webhooks and payment-like operations are idempotent (dedupe by event or
  idempotency key) and verify the sender's signature.
- Times are stored and sent in UTC (ISO 8601); convert only for display.
- Don't change a response shape existing clients depend on; add fields, or
  version the endpoint.

## Logging

- Log events with enough context to debug (request id, route, status, timing).
  Never log passwords, tokens, keys, full card numbers or other personal data.

## Lessons from reviews (append one line per real mistake: date, what, rule)
