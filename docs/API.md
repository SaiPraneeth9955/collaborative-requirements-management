# API and collaboration contracts

All routes use `/v1`. The HTTP and WebSocket listeners share the Express HTTP server. The cookie-authenticated frontend must exactly match `CRM_WEB_ORIGIN`. Each mutating REST request requires `Origin` and, once authenticated, `X-CSRF-Token`. Request bodies are JSON with a 32 KiB limit. Unknown object properties are rejected for the defined mutation contracts. The backend constructs its database queries directly from validated fields.

## Authenticated HTTP examples

The examples below assume the host development profile and shell variables. Replace example identities with the values returned by the relevant creation operations. Secrets should be read from a local input mechanism rather than placed in shell history.

```http
POST /v1/register HTTP/1.1
Origin: http://localhost:3000
Content-Type: application/json

{"name":"Morgan Ellis","email":"morgan@example.test","password":"<local password of 12-128 characters>"}
```

The registration response has status 201 and `{"key":"<user UUID>"}`. `POST /v1/login` accepts only `email` and `password`, sets `crm_session` as an HttpOnly SameSite Strict cookie, and returns `{"user":{"key":"…","name":"…","email":"…"},"csrf":"…"}`. `GET /v1/session` returns the current session identity and CSRF token. `POST /v1/logout` requires a cookie and CSRF and returns 204.

```http
POST /v1/workspaces HTTP/1.1
Origin: http://localhost:3000
Content-Type: application/json
Cookie: crm_session=<issued token>
X-CSRF-Token: <issued CSRF token>

{"name":"Platform engineering","project":"Checkout reliability"}
```

Response 201: `{"tenant":"<UUID>","project":"<UUID>"}`. `GET /v1/workspaces` returns organizations and permitted project memberships. The organization key in these responses is the tenant UUID. `GET /v1/workspaces/:tenant/projects` lists projects the session actor may access. `POST` to the same route accepts `{"name":"…"}` and returns a project UUID.

### Documents

`GET /v1/workspaces/:tenant/projects/:project/documents?after=<UUID>&search=<text>` accepts optional cursor and bounded title search. It returns `{items:[{key,title,sequence,reviewVersion}],next}` with up to 50 items. `POST` accepts `{"title":"Checkout recovery specification"}` and returns `{"key":"<document UUID>"}`.

The following document endpoints share the base path `/v1/workspaces/:tenant/documents/:document`.

| Method | Suffix | Request JSON | Result |
|---|---|---|---|
| GET | none | none | Canonical draft and sequence |
| GET | `/access` | none | Current role, durable membership version, granted capabilities |
| POST | `/compact` | `{}` | Verified watermark and optional hash |
| GET | `/reviews` | none | Bounded revision history |
| POST | `/reviews` | `{}` | Created review with key, snapshot, immutable hash, author, status and version |
| GET | `/snapshots/:snapshot` | none | Snapshot identity, sequence, kind, hash, canonical content |
| POST | `/reviews/:review/decision` | `{"snapshot":"UUID","hash":"64 hex chars","decision":"approve","reason":"Accepted"}` | Updated review |
| POST | `/reviews/:review/publish` | `{"snapshot":"UUID","hash":"64 hex chars"}` | Unique persisted baseline |
| GET | `/baselines` | none | Bounded baseline listing |
| GET | `/comments` | none | Comments with orphaned indicator |
| POST | `/comments` | `{"block":"UUID","body":"Feedback","parent":"optional UUID"}` | Created comment and anchor |
| PATCH | `/comments/:comment` | `{"resolved":true}` | Updated comment |
| GET | `/audit` | none | Bounded tenant-document audit history |
| POST | `/members` | `{"email":"person@example.test","role":"reviewer"}` | 201; project membership created |
| GET | `/members` | none | Owner-authorized project membership identities, roles and revisions |
| PATCH | `/members/:member` | `{"role":"revoked"}` | New membership role and durable revision |

Role enum for grant: `reader`, `editor`, `reviewer`, `owner`. Change additionally allows `revoked`. The member route parameter is the user UUID, not the internal MongoDB ObjectId. A project owner cannot change their own role through this route. Comment creation permits a parent comment only within the same document and block. The response resolves the anchor on subsequent listing. Review decision enum includes `approve` and `changes-requested`. Publication is idempotent per review. The independent reviewer cannot be the review author.

The draft and snapshot canonical content schema is:

```json
{
  "version": 1,
  "blocks": [
    {
      "id": "00000000-0000-4000-8000-000000000001",
      "kind": "functional",
      "rank": 100,
      "priority": "high",
      "title": "Idempotent capture",
      "content": "Retransmitted capture requests return the original result."
    }
  ]
}
```

The server generates canonical content from the binary Yjs state; this JSON is a read representation and cannot be used as an authoritative whole-document replacement. A mutation must use the binary update protocol. See `shared/document.ts` for exact bounds and types.

## WebSocket v1

The upgrade URL is `/v1/collaboration`. An authenticated session cookie and exact configured Origin are required. Upgrade rejects missing/expired sessions with 401, invalid origin with 403 and quota exhaustion with 429. The server responds with a versioned `hello`. A client sends a validated `subscribe` containing tenant and document UUID; the server acknowledges `subscribed` after authoritative access validation. One document per connection. The binary vector frame follows subscription.

| Byte | Frame direction | Remaining bytes |
|---:|---|---|
| 1 | Client or server | Yjs encoded state vector |
| 2 | Client | Exactly 36 UTF-8 ASCII UUID bytes, then Yjs update (max 64 KiB) |
| 3 | Server | Yjs encoded state difference |

```ts
const frame = new Uint8Array(37 + update.length);
frame[0] = 2;
frame.set(new TextEncoder().encode(stableIdentity), 1);
frame.set(update, 37);
socket.send(frame);
```

An accepted update returns `{"version":1,"type":"ack","id":"…","sequence":12,"duplicate":false}`. The acknowledgement closes the sender's pending identity. If an acknowledgement is lost, retry the same bytes and identity. A conflicting byte hash or actor is rejected with `status:409`. A duplicate matching identity returns the original sequence and `duplicate:true`. It does not produce another log row.

The peer state frame represents an encoded authoritative state difference. State-vector exchange reduces duplicate structures. The server tracks the last vector transmitted per connection; a new connection provides the browser's true vector again. A missing notification triggers periodic durable reconciliation. State-difference frames include deletion information and should be applied through `Y.applyUpdate`.

Presence control frames are `{"version":1,"type":"presence","block":"UUID or null"}`. The server sends `participants` containing the user, name and active requirement, with best-effort distributed TTL leases when Redis is available. An update cannot grant a participant permission. The server may send `{"version":1,"type":"error","status":403,"message":"Permission denied"}` and close an unauthorized connection with code 1008. Slow or overloaded connections may close with 1013. The client must reauthenticate and resynchronize after closure.

## Verification and coverage

The deployed routes and frames are exercised by 45 targeted actual checks in `tests/contracts.mjs`, alongside `tests/browser-smoke.mjs`, `tests/dual-gateway.mjs`, `tests/gateway-restart.mjs` and `tests/crash-boundaries.ts`. Domain-level correctness is separately tested against MongoDB. The endpoint tables accompany route-specific Zod schemas and the shared protocol schema. Generated OpenAPI/client types and exhaustive combinations of every endpoint's request/response schema remain additional contract-hardening work.
