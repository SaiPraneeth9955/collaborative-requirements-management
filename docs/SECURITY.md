# Security architecture and threat model

## Assets and actors

Protected data includes private requirements, historical snapshots, approval decisions, user accounts, membership roles, comments, audit records and pending local edits. Actors include ordinary readers/editors/reviewers, owners, a compromised or malicious authenticated client, an unauthenticated network client, a misconfigured gateway and an operator with infrastructure access. Threats include horizontal cross-tenant access, forged roles, stale review approval, stolen session tokens, malicious updates, storage corruption, replay, queue exhaustion and accidental disclosure in shared caches.

## Trust boundaries

The browser is untrusted. A cached local draft or hidden control cannot confer a server permission. The gateway authorizes each protected operation using the MongoDB membership and session record. MongoDB owns the durable log and review workflow. Redis is a replaceable notification channel and TTL participant store. A Redis notification cannot authenticate a user or create a durable update. The local administrative account is distinct from the normal database-scoped app user. The deployment confines database ports to loopback or a private Compose network.

| Threat | Implemented mitigation | Verification / residual risk |
|---|---|---|
| Cross-tenant document read or mutation | Tenant/project membership checks, UUID validation, scoped indexes | Real domain tests; expand all HTTP/WS negative cases |
| Revocation racing a submission | Same transaction membership write fence and revocation write | Repeated race integration test; existing offline data cannot be remotely erased |
| Forged/expired session | Cryptographic random token, token hash, TTL plus explicit expiry | Cookie-authenticated browser and gateway tests; no federated identity |
| Cookie CSRF and cross-origin WS | Origin allowlist, SameSite Strict, HttpOnly, CSRF token on state-changing REST routes | Dedicated origin checks; configure HTTPS/secure cookies beyond local HTTP |
| Password disclosure | Salted scrypt hash, constant-time comparison, dummy derivation, bounded password input | Local account model; no credential-recovery email or MFA |
| NoSQL injection | Zod validation of primitives and strict mutation objects, server-constructed queries, regex escaping | Malformed request tests and source inspection |
| HTML/script injection | Native input fields and React text rendering, no arbitrary executable HTML schema | Schema validation; comprehensive XSS fuzzing remains outstanding |
| Malformed binary update | Payload bounds, isolated Y.Doc candidate, canonical root/field validation, causal dependency checks | Integration tests include malformed update; more adversarial complexity testing required |
| Replay / identity collision | Scoped unique update receipts, actor and input hash comparison | Real MongoDB retransmission and conflicting identity test |
| Approval substitution | Review ID, exact snapshot ID, canonical hash, latest review version and independent reviewer | Real domain approval and publication checks |
| Unbounded connection work | Fixed max payload, total/per-user quotas, work queue limit, output backpressure, heartbeat | Exploratory saturation experiment, bounded rejection behavior |
| Missed Redis messages | Durable MongoDB catch-up; Redis noeviction and bounded queue | Actual pause/resume and cross-process smoke |
| Cross-account offline storage | Scope by user/tenant/document, explicit logout cleanup, local cached account separate from authoritative session | Browser offline fixture; storage failure and account-switch edge cases need expanded tests |
| Cache leakage | Static shell only, authenticated dynamic route uses no-store, REST no-store, private content in intentional IndexedDB | Inspect cache boundaries; deeper cache abuse and browser profile testing pending |
| Secret leakage | Git-ignore environment files; source and SBOM scans; synthetic fixtures | Do not publish raw credentials, storage dumps or private internal material |

## Transaction ordering

Every content mutation performs a membership fence inside the same MongoDB transaction as the receipt, sequence increment and binary update. ACL changes write the same membership record. A conflicting transaction retries with authoritative data, producing a clear mutation authorization ordering. Read operations use a snapshot transaction and may observe access valid at that snapshot even if revocation occurs afterward. Connection synchronization repeats authorization checks and closes revoked participants. This is a transactional access model, rather than a distributed cache-invalidation guarantee.

## Session and cookie configuration

The local session cookie uses `HttpOnly`, `SameSite=Strict`, a root path, expiry and the configured secure flag. HTTPS deployments must set `CRM_SECURE_COOKIE=true`, use a trusted TLS frontend and update the gateway's allowed origin and public URLs. Use deliberate secret management. The local database bootstrap password has administrative rights only for initialization and isolated test fixtures. Normal application runtime connects to `crm_app` with `readWrite` scoped to its database. Session authentication checks expiration and token hash, and logout deletes the session record. Authoritative mutation ordering with concurrent session deletion has not been exhaustively studied.

## Failure hooks

Fault injection is enabled only when the actual gateway process starts with `NODE_ENV=test`, a specific `CRM_FAULT_BOUNDARY` and exact `CRM_FAULT_TARGET`. No HTTP or WebSocket field changes those environment variables. The hook writes a boundary marker and terminates that configured process. Production runtime should never include these test environment values. The test script starts a separate loopback process to exercise actual failure boundaries.

## Limitations

This application is an engineering reference and local collaboration deployment. A public production deployment would require a TLS and reverse-proxy policy, stronger strict CSP compatible with Next.js, account recovery and MFA, distributed throttling, comprehensive adversarial CRDT workloads, audit retention controls, security monitoring and independent security assessment. It does not claim penetration-test certification or arbitrary high-availability guarantees. The local replica set contains one member. The public demonstration strategy uses synthetic recorded evidence rather than exposing the development database or gateway.
