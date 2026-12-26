# Real-Time Collaborative Requirements Management Platform

**Engineering specifications, durable collaboration and revision-bound approval.**

[![Verification workflow](https://github.com/SaiPraneeth9955/collaborative-requirements-management/actions/workflows/verify.yml/badge.svg)](https://github.com/SaiPraneeth9955/collaborative-requirements-management/actions/workflows/verify.yml)

A local-first engineering specification workspace combining structured Yjs coauthoring, offline continuity, journaled MongoDB transactions and immutable review approval. Next.js and React present the workspace, while Express provides REST and binary WebSocket interfaces. Redis coordinates independent gateways when enabled.

![Next.js 16.5.2](https://img.shields.io/badge/Next.js-16.5.2-29303b) ![React 19.3.1](https://img.shields.io/badge/React-19.3.1-334b9a) ![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24_LTS-334b9a) ![MongoDB 8.0.40](https://img.shields.io/badge/MongoDB-8.0.40-334b9a) ![Redis 7.4.12](https://img.shields.io/badge/Redis-7.4.12-334b9a) ![Yjs 13.6.33](https://img.shields.io/badge/Yjs-13.6.33-334b9a) ![License MIT](https://img.shields.io/badge/license-MIT-334b9a)

![Authenticated collaborative requirements document with independently authored content](evidence/screenshots/workspace.png)

*Actual application capture from the Chromium collaboration workflow. The fixture is a synthetic checkout recovery specification.*

[Engineering briefing (8-page PDF)](output/pdf/engineering-briefing.pdf) · [Demonstration video (80.8 s, MP4)](output/video/engineering-demonstration.mp4) · [Caption file](output/video/captions.vtt) · [Verification ledger](docs/VERIFICATION.md)

## Contents

- [The engineering problem](#the-engineering-problem)
- [Capabilities and verification evidence](#capabilities-and-verification-evidence)
- [Product walkthrough](#product-walkthrough)
- [System architecture and trust boundaries](#system-architecture-and-trust-boundaries)
- [Structured requirements and CRDT convergence](#structured-requirements-and-crdt-convergence)
- [Durable update protocol](#durable-update-protocol)
- [MongoDB data model and indexing](#mongodb-data-model-and-indexing)
- [Snapshotting, compaction and reconstruction](#snapshotting-compaction-and-reconstruction)
- [Offline synchronization and browser storage](#offline-synchronization-and-browser-storage)
- [Two-gateway collaboration with Redis](#two-gateway-collaboration-with-redis)
- [Authentication, authorization and security](#authentication-authorization-and-security)
- [Comments, reviews and release baselines](#comments-reviews-and-release-baselines)
- [Frontend engineering](#frontend-engineering)
- [REST and WebSocket contracts](#rest-and-websocket-contracts)
- [Run locally](#run-locally)
- [Verification methodology](#verification-methodology)
- [Performance and database evidence](#performance-and-database-evidence)
- [Recovery, backup and operations](#recovery-backup-and-operations)
- [Trade-offs and remaining limitations](#trade-offs-and-remaining-limitations)
- [Repository map and documentation](#repository-map-and-documentation)
- [License](#license)

## The engineering problem

Engineering requirements change across teams, browser sessions and release cycles. An architect may revise a requirement while a product engineer adjusts its acceptance criterion. A reviewer needs to approve the revision they actually read, even while another person edits the working draft. A network interruption must preserve a local change without falsely indicating a server commit.

The interface and protocol separate three states:

- **Locally edited:** the browser applied a CRDT transaction and attempts to retain its local replica in IndexedDB.
- **Durably acknowledged:** an authorized binary update, receipt and sequence committed to MongoDB with majority journaled write concern.
- **Approved:** an independent reviewer made a decision bound to an immutable snapshot identity and canonical content hash.

Owners create workspaces, projects and specifications, grant roles, coauthor, annotate, freeze and review revisions, then publish an approved baseline. A one-member replica set supports transactions without failover. No paid cloud or GPU is required. Enterprise federation, product variants, signatures, GraphQL and attachments remain outside scope.

## Capabilities and verification evidence

The following workflows have executable evidence. These are scoped observations from the recorded fixtures, not guarantees of arbitrary production workloads.

| Area | Observed verification | Evidence |
|---|---|---|
| Initial feasibility | Authenticated MongoDB transaction rollback, cross-process Redis pub/sub, WebSocket authentication rejection, two-browser concurrent editing, IndexedDB recovery and reconstruction | [Probe](evidence/feasibility-result.json) |
| Domain persistence | Unique update identities, concurrent sequence assignment, compaction, read permissions and revision-bound publication | [Integration report](evidence/domain-integration.json) |
| CRDT logical convergence | 30 deterministic permutations across 2, 5 and 10 independently created Yjs replicas | [Seeded study](evidence/convergence-study.json) |
| End-to-end Chromium workflow | Independent authenticated browser contexts, structured edits, anchored feedback, review approval, publication and offline reload | [Chromium report](evidence/browser-smoke.json) |
| Independent gateways | Cross-process propagation, distributed presence, missed notification catch-up while Redis was paused, identity retransmission and fresh reconstruction | [Dual gateway](evidence/dual-gateway.json) |
| Backup and restore | Source/restore collection counts, logical requirements, state vector, review hashes, decisions, baseline and membership checks | [Backup report](evidence/backup-restore.json) |
| Database indexes | Actual explain execution statistics on equal synthetic fixtures before and after compound indexes | [Query experiment](evidence/database-explain.json) |
| Queue scaling investigation | 10-client exploratory workload exposed saturation. Comparable optimized rerun completed all submitted updates within its measurement window | [Before](evidence/workload-before-incremental-fanout.json), [after](evidence/workload-after-incremental-fanout.json) |

## Product walkthrough

### Library and concurrent authoring

Register, create a workspace and project, then open a specification and grant a second account access. The document-local outline and typed block controls support editing, priority, reorder, undo and redo. The status shows pending updates separately from durable receipts.

![Authenticated project library](evidence/screenshots/library.png)

![Structured collaborative draft](evidence/screenshots/workspace.png)

### Offline continuity and feedback

Disconnect, edit, reload the locally cached shell and recover the scoped IndexedDB draft. Reconnect to exchange state vectors and submit retained identities. A feedback record attaches to a requirement's stable UUID and relative text position; an unavailable position is explicitly orphaned.

![Offline working draft after reload](evidence/screenshots/offline.png)

![Anchored feedback](evidence/screenshots/anchored-feedback.png)

![Durable synchronization after reconnection](evidence/screenshots/reconnected.png)

### Freeze, approve and publish

A review freezes the authorized sequence and canonical hash. An independent reviewer selects that revision and records a decision. Publication references the matching approved snapshot; the working draft remains separately editable. A later review version cannot inherit the earlier approval.

![Frozen review](evidence/screenshots/frozen-review.png)

![Exact revision approved](evidence/screenshots/approved-review.png)

![Published review](evidence/screenshots/published-review.png)

![Structured revision comparison](evidence/screenshots/revision-comparison.png)

### Responsive and recovery states

The outline becomes an independent scrolling region on a narrow viewport, while authoring fields and comparisons reflow into one column. Offline edits made after revocation remain in the local replica and receive a rejection when the server revalidates access.

![Mobile authoring at 390px](evidence/screenshots/mobile.png)

![Explicit permission revocation](evidence/screenshots/revoked.png)

![Project access management and audit history](evidence/screenshots/access-history.png)

## System architecture and trust boundaries

The browser constructs a locally persisted Yjs replica; Next.js renders the shell and account route. Express authorizes and validates REST and WebSocket traffic. Mongoose/MongoDB own durable transactions and schemas. Optional Redis distributes notification hints and presence.

```mermaid
flowchart LR
  subgraph Browser[Browser trust boundary]
    UI[Next.js / React workspace]
    Y[Y.Doc and structured editor]
    IDB[(Scoped IndexedDB)]
    SW[Safe shell service worker]
    UI <--> Y
    Y <--> IDB
    SW --> UI
  end
  subgraph Application[Application services]
    HTTP[Express REST and sessions]
    WS[WebSocket collaboration gateway]
    Domain[Authorization and domain transactions]
    HTTP --> Domain
    WS --> Domain
  end
  Mongo[(MongoDB replica set)]
  Redis[(Redis notifications / TTL presence)]
  UI -->|Cookie, CSRF, HTTP| HTTP
  Y <-->|Binary updates and state vectors| WS
  Domain -->|Authoritative writes| Mongo
  WS <-->|Post-commit notifications| Redis
```

### Component responsibilities

| Component | Responsibility | Ownership |
|---|---|---|
| Next.js App Router | Public static shell, lazy client editor, route fallback and private server-rendered account data | Browser presentation and safe rendering |
| React | Requirements outline, domain controls, review views, status and feedback | Ephemeral UI state |
| Yjs | CRDT document structures, binary updates, encoded state vectors | Collaborative draft content |
| y-indexeddb | Local replica persistence | One user/tenant/document namespace in browser |
| Service worker | Retrieve known static assets and offline shell | Non-sensitive cache |
| Express | JSON API boundaries, session authentication, origin and CSRF checks | Authoritative request validation |
| WebSocket gateway | Versioned frames, connection quotas, queues, acknowledgement and re-synchronization | Transport and local registry |
| Mongoose / MongoDB | Schemas, membership revisions, receipts, update sequences, snapshots, decisions and baseline transactions | Authoritative durable state |
| Redis | Commit notification fanout and ephemeral participant leases | Bounded, replaceable coordination |

### Cross-process collaboration

```mermaid
flowchart TB
   A[Browser A] <-->|WebSocket A| GA[Gateway A]
   B[Browser B] <-->|WebSocket B| GB[Gateway B]
   GA -->|Transaction and read| DB[(Shared MongoDB)]
   GB -->|Transaction and read| DB
   GA <-->|Notification / presence| R[(Redis)]
   GB <-->|Notification / presence| R
   GA -.->|Periodic durable catch-up| DB
   GB -.->|Periodic durable catch-up| DB
```

### Authoritative state categories

Content, access-control, workflow and presence have separate ownership. The collection table details their durable fields.

## Structured requirements and CRDT convergence

The single shared map `blocks` contains UUID-keyed Y.Map entries. Each has `kind`, numeric `rank`, `priority`, a Y.Text title and Y.Text content. The types include objectives, functional requirements, acceptance criteria, constraints, dependencies, non-goals and technical notes. Priority is separately validated. The canonical schema is bounded to 500 blocks, 240-character titles and 40,000-character content fields, with a separate encoded-state limit. Unknown document roots and invalid field types are rejected.

```text
Y.Doc
└── Y.Map('blocks')
    └── UUID → Y.Map
        ├── kind      functional
        ├── rank      100
        ├── priority  high
        ├── title     Y.Text('Idempotent capture')
        └── content   Y.Text('Retransmitted requests return the original result.')
```

Native semantic controls bind each text field to incremental Y.Text insertions/deletions based on common prefix and suffix. This structured plaintext domain avoids executable markup and a custom rich-text engine. A local-origin Y.UndoManager tracks editing operations. Reordering changes ranks; deterministic rank/UUID sorting resolves equivalent final logical order even if concurrent reorder operations conflict semantically. Authorization and review state remain outside the shared root.

### Update semantics

Yjs updates are associative, commutative and idempotent when applied with their causal dependencies. Independent replicas may receive compatible changes in different transport order. The binary structures represent insertions and deletion information, rather than a replacement of the entire document. Receipt uniqueness is an additional application invariant: a retransmitted identity and identical bytes return the original sequence; conflicting actor or hash is rejected.

```mermaid
sequenceDiagram
    participant A as Replica A
    participant G as Gateway
    participant B as Replica B
    A->>A: Local Y.Text edit (update A)
    B->>B: Local structured edit (update B)
    A->>G: Binary update A + stable identity
    B->>G: Binary update B + stable identity
    G->>G: Serialize commits in MongoDB
    G-->>A: Durable receipt A
    G-->>B: Durable receipt B
    G-->>A: Committed state change B
    G-->>B: Committed state change A
    A->>A: Apply update B
    B->>B: Apply update A
```

The server reconstructs an isolated candidate within an authorized transaction and applies the proposed update. Remaining causal dependencies, invalid root/schema and oversized encoded state cause rejection. The candidate is destroyed, so bad bytes cannot mutate an in-memory authoritative singleton.

### State vectors

A Yjs vector summarizes each replica's known client clocks. The browser submits its vector after subscription; the server returns a state difference and authoritative vector. Subsequent server fanout can use the last vector sent to a connection. The server sequence is a separate durable order, and an offline vector can contain edits not yet accepted by MongoDB.

```mermaid
sequenceDiagram
    participant B as Browser replica
    participant G as Gateway
    participant M as MongoDB
    B->>G: Subscribe (tenant, document)
    G->>M: Authenticate project access
    G-->>B: Subscribed
    B->>G: Encoded local state vector
    G->>M: Load snapshot and ordered update tail
    G-->>B: Encoded state difference
    G-->>B: Encoded authoritative state vector
    B->>G: Retained pending binary updates
    G->>M: Validate and commit updates
    G-->>B: Durable acknowledgements
```

### Canonical hash

Canonical format version 1 is `{version:1,blocks:[...]}`; block properties appear in fixed order `id, kind, rank, priority, title, content`. Blocks are sorted by rank then UUID, serialized as UTF-8 JSON and hashed with SHA-256. Logical content is independent of raw CRDT binary encoding. The hash binds immutable review decisions to an exact snapshot; it is not a user's digital signature or external notarization.

## Durable update protocol

### Commit ordering

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant M as MongoDB
    participant R as Redis
    participant P as Peer gateway
    C->>G: update(identity, bytes)
    G->>M: Start snapshot transaction
    G->>M: Membership mutation fence
    G->>M: Check receipt identity and byte hash
    G->>M: Reconstruct authoritative draft
    G->>G: Validate isolated candidate
    G->>M: Compare sequence and insert update and receipt
    G->>M: Commit (majority, journal)
    M-->>G: Commit success
    G-->>C: ack(identity, sequence, duplicate)
    G->>R: Best-effort committed-scope notification
    R-->>P: Notification
    P->>M: Authoritative catch-up
    P-->>P: Revalidate connected peer access
    P-->>C: Peer state where subscribed
```

A transaction includes the membership fence, receipt lookup, authoritative reconstruction, sequence compare-and-set, binary update and receipt. `withTransaction()` resolves with majority journaled write concern before acknowledgement. Only afterward does the gateway schedule peer catch-up and Redis notification.

### Failure boundaries

```mermaid
flowchart TD
    Submit[Submitted update] --> Validate[Authorize and validate]
    Validate --> Commit[Transactional commit]
    Commit --> Ack[Durable acknowledgement]
    Ack --> Notify[Notify peers]
    Validate -.Crash before commit.-> Retry[Retry stable identity]
    Commit -.Crash before ack.-> Retry
    Ack -.Crash before fanout.-> Catch[Durable peer catch-up]
    Retry --> Receipt{Receipt exists?}
    Receipt -->|No| Validate
    Receipt -->|Yes, same actor/hash| Ack
    Receipt -->|Conflicting actor/hash| Reject[409 conflict]
```

After a lost acknowledgement, retransmit the original identity and bytes. The retained receipt provides the original committed sequence, or the operation can validate and commit if no receipt exists.

### Queue bounds and lifecycle

A bounded payload, per-user/global connection quotas, fixed connection work queues, output byte threshold and heartbeat protect the gateway. A slow or overloaded client is closed and must reauthenticate/resynchronize.

## MongoDB data model and indexing

A one-member replica set provides genuine transaction capability. Every domain record carrying a document scope contains explicit tenant and document identities. Mongoose schemas validate stored values and enforce compound indexes. The service constructs query operators from parsed primitive data.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ PROJECTS : contains
    PROJECTS ||--o{ DOCUMENTS : contains
    PROJECTS ||--o{ MEMBERSHIPS : scoped_to
    USERS ||--o{ MEMBERSHIPS : has
    USERS ||--o{ SESSIONS : establishes
    DOCUMENTS ||--o{ CRDT_UPDATES : sequence
    DOCUMENTS ||--o{ UPDATE_RECEIPTS : identity
    DOCUMENTS ||--o{ SNAPSHOTS : freezes
    DOCUMENTS ||--o{ ANCHORED_COMMENTS : anchors
    SNAPSHOTS ||--o{ REVIEWS : reviewed_by
    REVIEWS ||--o{ REVIEW_DECISIONS : records
    REVIEWS ||--o| RELEASE_BASELINES : publishes
    DOCUMENTS ||--o{ AUDIT_RECORDS : history
```

| Collection | Important fields | Key indexes and invariants |
|---|---|---|
| `organizations` | `key`, name | Unique organization UUID |
| `users` | `key`, email, display name, password hash | Unique UUID and normalized email |
| `projects` | `tenant`, `key`, name | Unique tenant/project identity |
| `memberships` | tenant, project, user, role, revision, authorization fence | Unique tenant/project/user tuple |
| `documents` | tenant, project, key, title, sequence, snapshot watermark, review version | Unique tenant/document plus tenant/project/key listing index |
| `crdt_updates` | tenant, document, assigned sequence, bytes | Unique tenant/document/sequence |
| `update_receipts` | tenant, document, identity, actor, input byte hash, sequence | Unique tenant/document/identity, persists after compaction |
| `snapshots` | tenant, document, key, sequence, kind, bytes, vector, content hash, canonical content | Unique tenant/document/key and latest-kind/watermark lookup |
| `reviews` | tenant, document, key, snapshot, hash, review version, author, status | Unique review identity and document review version |
| `review_decisions` | tenant, document, review, snapshot, hash, reviewer, decision, reason | Unique review/reviewer decision |
| `anchored_comments` | tenant, document, key, block ID, relative anchor, author, body, sequence, resolved, optional parent | Unique comment identity, block lookup |
| `release_baselines` | tenant, document, key, review, snapshot, hash, publisher | Unique baseline identity and one baseline per review |
| `audit_records` | tenant, document, actor, correlation, action, domain details | Tenant/document/time lookup |
| `sessions` | token hash, user, CSRF token, expiry | Unique token hash, TTL index on expiry |

The listing index follows tenant/project equality fields and the UUID cursor; the update-log index follows tenant/document equality fields and sequence range. Snapshot retrieval is indexed by tenant/document/kind and descending sequence. Search escapes user regex metacharacters and restricts the project slice; unanchored case-insensitive matching still has a scalability limit.

Write authorization uses a membership fence inside each mutation transaction, while pure read checks take a snapshot without creating a membership write. A committed revocation and content mutation contend on the same membership record. The authorization boundary is the committing mutation transaction; a read may observe authority that was valid at its snapshot.

Log compaction removes updates safely covered by a verified snapshot. Update receipts remain for stable retransmission identity, and review snapshots are never compacted as mutable draft state. Current retention of receipts and earlier snapshots creates ongoing storage growth; an explicit retention horizon and policy are needed before long-term production deployment.

## Snapshotting, compaction and reconstruction

Reconstruct in a fresh Y.Doc by applying the latest compaction snapshot at or below the requested sequence, followed by the ordered update tail. Reject gaps, incomplete tails and invalid canonical content.

```mermaid
flowchart LR
    S0[Existing snapshot through #120] --> D[Fresh Y.Doc]
    U1[Update #121] --> D
    U2[Update #122] --> D
    U3[Update #123] --> D
    D --> V[Validate canonical representation]
    V --> NS[New verified snapshot through #123]
    NS --> T[Transaction: advance watermark and remove covered log]
    T --> U4[Retain later update #124 and beyond]
```

An authorized transaction reconstructs the observed sequence, freezes encoded state, vector and canonical hash, verifies the snapshot in a fresh Y.Doc, advances the metadata watermark and removes all covered update rows atomically.

Concurrent mutation and compaction conflict on document metadata; retry reconstructs the current state. An interrupted transaction preserves the previous state. Compaction at an identical watermark is a no-op. Immutable review snapshots and receipts remain separate.

### Why preserve both CRDT bytes and canonical content?

The encoded state preserves causal identities and deletion information; canonical content supports stable hashes, comparisons and independent inspection.

## Offline synchronization and browser storage

The browser hydrates an IndexeddbPersistence replica under `user:tenant:document` scope before opening the authenticated connection. A pending queue retains stable update identities. Local changes remain visible while disconnected, and the service worker caches only the safe root shell and same-origin `/_next/static/` assets. The private account route and authenticated APIs are excluded from shell caching.

```mermaid
stateDiagram-v2
    [*] --> LocalHydration
    LocalHydration --> Connecting: local state restored
    LocalHydration --> Offline: network unavailable
    Connecting --> Synchronizing: authenticated subscription
    Synchronizing --> Pending: submit retained updates
    Pending --> DurablySaved: all acknowledgements received
    DurablySaved --> Pending: local CRDT change
    Connecting --> Offline: connection closes
    DurablySaved --> Offline: connection closes
    Offline --> Pending: local edits available
    Offline --> Connecting: online event or periodic retry
    Synchronizing --> Rejected: validation error
    Pending --> Revoked: server rejects authorization
    Rejected --> Connecting: retry permitted after recovery
```

1. Open a specification online and wait for durable synchronization.
2. Disconnect; edit Y.Text and structured fields. The UI reports local or awaiting synchronization.
3. Reload the cached shell offline and recover the scoped IndexedDB draft. Make another edit.
4. Reconnect using the browser online event or periodic retry. Reauthenticate and subscribe, exchange vectors and retransmit pending identities.
5. Accept only server-durable acknowledgements. If authority changed offline, show rejection/access revoked and retain the existing local draft for recovery.

Cached account identity locates the local namespace and cannot authorize backend operations. Logout attempts to clear browser workspace storage. A disconnected device cannot be forcibly erased. The separate pending-identity localStorage and y-indexeddb mechanisms have quota and crash limits; a coordinated IndexedDB transactional outbox is future hardening. The tests verify normal offline editing, reload and reconnect across actual browser engines, not every possible disk failure.

## Two-gateway collaboration with Redis

Redis Community Edition 7.4 uses 64 MiB maxmemory and `noeviction`. MongoDB retains the authoritative log, metadata, permissions, reviews and baselines. Pub/sub messages can be missed and are never the sole durable records.

### Commit publication

After durable commit, the gateway publishes a versioned tenant/document scope notification; peers reconcile authoritative sequence and state-vector differences. Duplicate and missed notifications are handled by coalesced and periodic catch-up.

Redis outage does not block MongoDB durability. Actual outage recovery is recorded in the dual-gateway evidence.

### Presence lease

Each gateway refreshes its scoped participant lease every five seconds with a 12-second expiry. The bounded participant list includes user, display name and active requirement ID; updates are throttled. A dead gateway lease expires. Redis loss leaves local presence available.

Presence can be stale during its expiry interval and never grants permission. Awareness is requirement-level, rather than a character-range cursor.

## Authentication, authorization and security

Local registration hashes passwords with a random salt and scrypt. Verification performs a constant-time derived-key comparison and a dummy derivation for unknown users. Random session token hashes and CSRF tokens live in MongoDB with explicit expiry checks and a TTL index. The session cookie is HttpOnly, SameSite Strict and configured Secure for HTTPS operation. Mutating REST calls require the configured browser origin and CSRF token; WebSocket upgrade checks origin and session. Session and project membership are revalidated during collaboration.

### Capabilities

| Capability | Reader | Editor | Reviewer | Owner |
|---|:---:|:---:|:---:|:---:|
| Read | Yes | Yes | Yes | Yes |
| Edit collaborative content | No | Yes | No | Yes |
| Comment / resolve | No | Yes | Yes | Yes |
| Create review | No | Yes | No | Yes |
| Approve or request changes | No | No | Yes | Yes |
| Publish | No | No | No | Yes |
| Manage project access | No | No | No | Yes |

```mermaid
flowchart TB
    UI[Client request] --> Identity[Authenticate cookie and session expiry]
    Identity --> Scope[Validate identifiers and requested tenant]
    Scope --> Access[Find document project and membership]
    Access --> Capability{Required role allowed?}
    Capability -->|No| Reject[403 / 404]
    Capability -->|Yes, read| Read[Authoritative transaction snapshot]
    Capability -->|Yes, write| Fence[Membership write fence]
    Fence --> Mutation[Validated domain mutation]
    Mutation --> Commit[Majority journaled commit]
```

Every mutation uses an authoritative membership write fence in the same transaction as the protected state change. A role change mutates the same record and increments the revision. Conflicting transactions retry and re-evaluate permission. If revocation commits first, an unauthorized new update cannot commit. If the earlier update commits first, it was authorized at its transaction boundary. Reads use a current transaction snapshot and periodic gateway reconciliation closes unauthorized subscriptions.

### Security controls and limits

UUID and enum validation, strict request objects and server-built queries mitigate arbitrary query operators. React and native fields render plain text without executable HTML. Binary messages, document sizes, JSON bodies, work queues and output buffers have explicit bounds. Login attempts and connections have bounded quotas. A heartbeat removes disconnected peers. The separate application MongoDB user is limited to the application database; the bootstrap account performs initialization. Redis is not public in Compose.

The [threat model](docs/SECURITY.md) maps implementations, observations and residual risks. Public deployment requires TLS, strict Next.js-compatible CSP, distributed throttling, account recovery/MFA and deeper malicious CRDT complexity testing. The local prototype has no security certification.

## Comments, reviews and release baselines

### Anchored feedback

Feedback is relational domain state. Creation resolves the requirement UUID and title Y.Text, stores a Yjs relative position and current sequence, and validates the parent if present. Listing resolves the anchor against current state; a missing/replaced type or legacy invalid position is explicitly orphaned, even if a UUID is reused.

The API supports replies, resolve and reopen. The UI currently exposes inline item-level feedback; arbitrary selected text ranges and richer notifications are outside scope.

### Immutable review snapshots

The transaction freezes content at the observed authoritative sequence, stores its canonical hash, and increments the document review version. Later draft updates do not mutate that snapshot.

Approval requires the requested review, exact snapshot identity/hash, current review version, allowed transition and independent authorized actor. Decision and status persist together. A changes-requested decision closes that review; a subsequent review is another frozen revision.

```mermaid
stateDiagram-v2
  [*] --> WorkingDraft
  WorkingDraft --> InReview: freeze snapshot R1
  InReview --> ChangesRequested: independent decision
  InReview --> Approved: independent approval of R1/hash
  ChangesRequested --> WorkingDraft: modify draft, create new review
  Approved --> Published: owner publishes exact R1/hash
  Published --> WorkingDraft: continue editing separate draft
```

### Approval and publication

Publication validates the persisted approval and creates one baseline per review in a transaction. A retry returns the existing baseline.

Canonical comparison joins stable requirement IDs and reports additions, removals and fields changed (kind, rank, priority, title, content). Compare a frozen revision against draft or another frozen revision; review snapshots survive compaction.

## Frontend engineering

The separate project library precedes a document-local outline and authoring surface. Inline feedback stays attached to the requirement; frozen revisions use a reading/comparison mode. Neutral paper, indigo actions and semantic synchronization colors support technical-document hierarchy.

### Rendering and hydration

Next.js prerenders the safe root shell. The editor is dynamically imported as a client component and constructs the Yjs lifecycle after mounting. The service worker registers only in the browser. The `account` route is server-rendered on demand and uses the incoming session cookie to request server-authorized data from the gateway with `cache: 'no-store'`. Its authenticated organization information is not serialized into the static offline shell or cached by the service worker.

```mermaid
flowchart LR
    A[Root static shell] --> H[Client hydration]
    H --> L[Authenticated library]
    L --> E[Lazy collaborative editor]
    E --> I[Local IndexedDB replica]
    E --> W[Authenticated WebSocket]
    U[Account request] --> SSR[Dynamic Server Component]
    SSR --> API[Backend session and membership checks]
```

React displays canonical blocks, feedback, revision selection and sync status. Y.Doc and undo manager lifecycles remain independent; a distinct remote transaction origin keeps remote edits out of local undo. Durable status depends on acknowledgements.

### Interaction and responsiveness

Semantic native fields and labeled keyboard controls support insertion, removal, reorder and undo. Narrow screens stack content and permit independent outline scrolling. Changes are displayed without disruptive animations.

## REST and WebSocket contracts

REST routes are versioned under `/v1`. Authenticated state-changing routes require an origin and CSRF token. Private responses use `Cache-Control: no-store`. Expected failures use `{"error":"message"}`. See [API contracts](docs/API.md) for detailed Zod-validated request bodies and examples.

| HTTP | Resource | Action |
|---|---|---|
| POST | `/v1/register` | Register a bounded local account |
| POST | `/v1/login` | Establish session, return user and CSRF token |
| GET | `/v1/session` | Read current authenticated identity |
| POST | `/v1/logout` | Revoke the current session |
| GET / POST | `/v1/workspaces` | List permitted workspaces / create workspace and initial project |
| GET / POST | `/v1/workspaces/:tenant/projects` | List accessible projects / create project |
| GET / POST | `/v1/workspaces/:tenant/projects/:project/documents` | Cursor list, title filter / create document |
| GET | `/v1/workspaces/:tenant/documents/:document` | Read authoritative canonical draft |
| POST | `…/compact` | Freeze verified compaction snapshot and remove covered update rows |
| GET / POST | `…/reviews` | List/create frozen reviews |
| POST | `…/reviews/:review/decision` | Record snapshot-bound review decision |
| POST | `…/reviews/:review/publish` | Publish exact approved baseline |
| GET | `…/snapshots/:snapshot` | Retrieve immutable snapshot content and hash |
| GET | `…/baselines` | List release baselines |
| GET / POST | `…/comments` | List resolved anchors / add feedback |
| PATCH | `…/comments/:comment` | Resolve or reopen feedback |
| GET | `…/audit` | Read review, publication and permission audit records |
| POST / PATCH | `…/members`, `…/members/:member` | Grant project membership or change roles |

The document suffixes share `/v1/workspaces/:tenant/documents/:document`. The document listing accepts optional UUID cursor and title filter. The access endpoint returns role, membership version and capabilities. Project management supports granting registered users roles, changing authorization and listing project memberships for authorized owners.

| Status | Meaning in this application |
|---|---|
| 400 | Invalid body, parameters, protocol envelope or query |
| 401 | Missing or expired session |
| 403 | Invalid origin, CSRF token or insufficient permission |
| 404 | Inaccessible or absent document, review, comment or parent |
| 409 | Duplicate resource, update identity conflict, mismatched review or stale revision |
| 413 | Oversized JSON/control frame/update |
| 422 | Invalid CRDT candidate, absent anchor or incompatible domain transition |
| 429 | Authentication attempt or connection bound reached |
| 503 | A dependency or unexpected service condition prevents the operation |

### WebSocket version 1

Connect to `/v1/collaboration` with a valid cookie and exact Origin. Control messages use version 1 JSON; binary Yjs payloads are native bytes.

```json
{"version":1,"type":"subscribe","tenant":"00000000-0000-4000-8000-000000000001","document":"00000000-0000-4000-8000-000000000002"}
```

| Direction | Type | Data |
|---|---|---|
| Client → server | JSON `subscribe` | Version, tenant and document UUID |
| Server → client | JSON `hello`, `subscribed` | Identity and subscription confirmation |
| Client → server | binary `1` | Encoded state vector |
| Client → server | binary `2` | Update identity and bounded binary bytes |
| Server → client | binary `3` | Authoritative state difference |
| Server → client | binary `1` | Authoritative state vector |
| Server → client | JSON `ack` | Update identity, assigned sequence, duplicate flag |
| Client ↔ server | JSON `presence` | Requirement-level awareness / participant list |
| Server → client | JSON `error` | Status and message; unauthorized subscription closes the connection |

```json
{"version":1,"type":"ack","id":"00000000-0000-4000-8000-000000000003","sequence":42,"duplicate":false}
```

The binary update frame starts with byte `2`, followed by the 36-character UUID and Yjs update bytes. Vector frames use byte `1`, state differences use byte `3`. One document is subscribed per socket. Transport closure or missing notifications trigger state-vector resynchronization. Test-only fault hooks require a matching process environment boundary and target, never a client frame.

## Run locally

### Requirements

- Node.js 24 LTS and npm. The host verification uses Node.js 24.20.0 and npm 11.19.0; the pinned Alpine application image reports Node.js 24.24.0.
- Docker Desktop or Docker Engine with the Compose plugin and sufficient capacity for the isolated MongoDB replica set.
- Chromium for the browser smoke. Playwright installs its supported browsers locally for cross-browser verification.

### Docker Compose application profile

Create `.env` from `.env.example` and supply two independent strong hexadecimal passwords. The administrative password bootstraps the isolated MongoDB replica set, while the application password creates a database-scoped user. The Compose initialization service waits for MongoDB to become primary before starting the gateway. Each image is pinned to its inspected digest.

```powershell
$mongoPassword = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
$appPassword = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
@("CRM_MONGO_PASSWORD=$mongoPassword", "CRM_APP_PASSWORD=$appPassword") | Set-Content .env
docker compose up --build -d
```

Open `http://localhost:27500`. The API is published on `http://localhost:27491`. For the optional dual profile, configure `CRM_REDIS_URL=redis://redis:6379` for gateway A and start both gateways with Redis. Gateway B is published on port `27492`.

```powershell
$env:CRM_REDIS_URL='redis://redis:6379'
$env:CRM_SECONDARY_API='http://localhost:27492'
docker compose --profile dual up --build -d
```

Set the allowlisted secondary origin and open `http://localhost:27500/?gateway=b` in a separate browser context. The selected endpoint survives reload in that session. [Actual dual browser bindings and workflow](evidence/browser-dual-gateway.json).

### Host development and evidence profile

`infra/setup-local.ps1` generates an ignored local environment if required and initializes the isolated replica set and app-scoped user. Existing volumes are preserved.

```powershell
npm ci
./infra/setup-local.ps1
npm run build
```

In one terminal, start the application gateway. By default, this uses the single process and MongoDB. Redis is only enabled when `CRM_REDIS_URL` is set.

```powershell
npm run api
```

In another terminal, start the Next.js application on localhost.

```powershell
npm exec next start -- --hostname localhost --port 3000
```

Open `http://localhost:3000`, register two users and create a project specification. Grant the second account project access in the access-management view, then exercise editing and independent review.

For the dual gateway profile, restart the primary with `CRM_REDIS_URL` configured and start a second process on its own port.

```powershell
$env:CRM_REDIS_URL='redis://127.0.0.1:27281'
npm run api
```

```powershell
$env:CRM_REDIS_URL='redis://127.0.0.1:27281'
$env:CRM_PORT='27482'
npm run api
```

Build the host frontend with `NEXT_PUBLIC_CRM_SECONDARY_API=http://localhost:27482`, then open a second browser context at `http://localhost:3000/?gateway=b`. Both origins are included in the generated CSP. To reproduce the dual-browser evidence, set `CRM_BROWSER_DUAL=1` and run `node tests/browser-smoke.mjs chromium` with both gateways active.

### Configuration reference

| Variable | Default / source | Purpose |
|---|---|---|
| `CRM_MONGO_PASSWORD` | Generated local secret | Administrative bootstrap and isolated integration fixtures |
| `CRM_APP_PASSWORD` | Generated local secret | Database-scoped application credential |
| `CRM_MONGO_URI` | Derived loopback URI if absent | Complete MongoDB application connection string |
| `CRM_WEB_ORIGIN` | `http://localhost:3000` | Accepted browser origin |
| `CRM_PORT` | `27481` | Express/WS infrastructure port |
| `CRM_BIND_HOST` | `127.0.0.1` | Bind address; overridden to container private interface |
| `CRM_REDIS_URL` | Absent | Enables Redis coordination when populated |
| `CRM_SECURE_COOKIE` | `false` for loopback HTTP | Set `true` when deploying behind HTTPS |
| `NEXT_PUBLIC_CRM_API` | `http://localhost:27481` | Build-time public gateway URL |
| `NEXT_PUBLIC_CRM_SECONDARY_API` | Absent | Optional allowlisted second gateway for independent browser sessions |
| `CRM_SERVER_API` | `http://localhost:27481` | Private Next.js server-side gateway URL |
| `CRM_BENCH_WARMUP` | 10 seconds | Workload warmup window |
| `CRM_BENCH_DURATION` | 30 seconds | Workload measurement window |
| `CRM_BENCH_REPETITIONS` | 3 | Independent repetitions per profile/client count |
| `CRM_BENCH_PROFILES` | `single,dual` | Active workload profile |
| `CRM_BENCH_CLIENTS` | `2,5,10` | Client levels |
| `CRM_BENCH_OUTPUT` | `evidence/sustained-workload.json` | Raw workload report |

## Verification methodology

### Executable checks

```powershell
npm run lint
npm run typecheck
npm run build
npm run feasibility
node --env-file=.env.feasibility node_modules/vitest/vitest.mjs run tests/domain.integration.test.ts tests/convergence.test.ts
node tests/browser-smoke.mjs chromium
node tests/browser-smoke.mjs firefox
node tests/browser-smoke.mjs webkit
node tests/dual-gateway.mjs
node --env-file=.env.feasibility --import tsx tests/crash-boundaries.ts
node --env-file=.env.feasibility --import tsx tests/backup-restore.ts
node --env-file=.env.feasibility --import tsx tests/database-explain.ts
node scripts/evidence-manifest.mjs
```

Relevant local services must be started. Real-service tests use synthetic fixtures; space registrations across the authentication rate-limit window. Preserve failures separately from retries.

### Seeded convergence

For each seed 1–30, the Yjs study creates 2, 5 or 10 independent replicas of a baseline, partitions their communication, independently performs text insertions/deletions, creates and removes blocks and changes ranks, then delivers a shuffled set of binary updates plus duplicates. The test merges the updates into a previously unconnected reference and compares canonical content and decoded vectors across replicas. A further encoded-state reconstruction verifies equivalent content. The original baseline remains unchanged. [Raw operations, seeds and delivery permutations](evidence/convergence-study.json).

### Actual browser verification

The Playwright harness creates independent authenticated sessions, concurrently authors requirements, attaches feedback, freezes and approves a review, publishes a baseline, edits/reloads offline and reconnects. It also checks structured comparison, server-rendered account, offline permission revocation and viewport reflow at 360, 390, 768, 1024, 1440 and 1920px. axe reports cover the exercised editor and published review states. The manual keyboard and accessibility-tree checks are scoped to these fixtures, not full WCAG certification. See the [verification ledger](docs/VERIFICATION.md).

### Supply chain

The npm lockfile pins versions; Compose images and GitHub Actions references are pinned. The verification workflow includes lint, type check, unit/integration/browser/protocol checks, production build, dependency audit, secret scanning, SBOM and evidence verification. A workflow definition is separate from an observed successful CI run. See [third-party licenses](docs/THIRD_PARTY.md).

## Performance and database evidence

### Workload definition

Real authenticated WebSocket clients each append one fixed five-character marker per second to an owned requirement. A fresh document per repetition isolates the fixture. Peer visibility ends when every other replica contains the exact marker, independent of Redis publication.

Record sample IDs, acknowledgement and peer-visible latency, error conditions, boundary counts and post-window drain independently. A drained backlog does not prove sustained delivery.

### Queue scalability investigation

The comparable exploratory study measured 2/5/10 clients with a 5-second warmup and 10-second measurement. Redundant reconstruction and fanout scheduling caused ten-client queue saturation; coalesced catch-up, sequence gating, incremental state vectors and snapshot reads removed redundant work while preserving mutation fences.

| Active client configuration | Before accepted / visible | After accepted / visible |
|---|---:|---:|
| One active gateway, 2 clients | 20 / 20 | 20 / 20 |
| One active gateway, 5 clients | 50 / 50 | 50 / 50 |
| One active gateway, 10 clients | 60 / 0 | 100 / 100 |
| Two active gateways, 2 clients | 20 / 20 | 20 / 20 |
| Two active gateways, 5 clients | 50 / 50 | 50 / 50 |
| Two active gateways, 10 clients | 92 / 48 | 100 / 100 |

Counts are measured at the window boundary. Optimized ten-client ACK p95 was 464.8/392.5 ms and all-peer p95 619.4/567.0 ms (one active/dual gateway, 100 measured samples each). The one-active configuration still had Redis enabled; the principal standalone study below disables it.

The exploratory sample is a scoped bottleneck investigation. Longer repeated workloads and larger documents require separate verification.

### Repeated sustained collaboration results

Three repetitions each at 2/5/10 clients, 10 s warmup and 30 s measurement, for standalone (Redis stopped) and independent dual gateway profiles. Identical core source fingerprint. Longer principal windows were constrained by shared host resources.

| Profile | Clients | Submitted | Acknowledged at end | Visible to all peers at end | ACK p95 across repetitions | All-peer p95 across repetitions |
|---|---:|---:|---:|---:|---:|---:|
| Standalone | 2 | 180 | 180 | 180 | 48.0–52.6 ms | 67.2–71.3 ms |
| Standalone | 5 | 450 | 450 | 450 | 184.6–597.1 ms | 256.4–1387.3 ms |
| Standalone | 10 | 900 | 899 | 880 | 680.8–732.5 ms | 962.8–1064.2 ms |
| Two gateways | 2 | 180 | 180 | 180 | 49.9–54.0 ms | 70.1–77.7 ms |
| Two gateways | 5 | 450 | 450 | 450 | 148.3–170.0 ms | 198.2–224.4 ms |
| Two gateways | 10 | 900 | 900 | 900 | 445.4–462.4 ms | 634.7–714.2 ms |

All principal runs eventually converged with no reported connection errors. Standalone ten-client runs had 880/900 peer-visible by the boundary and therefore do not establish comfortable sustainable 10 updates/s. Dual ten-client runs had 900/900. [Standalone raw data](evidence/sustained-standalone.json) · [Dual raw data](evidence/sustained-dual.json).

The larger fixture seeded 70 requirements (40,413 bytes), 30 s warmup and 60 s measurement. At boundary: 598/600 ACK, 580/600 all-peer visible; final drain 429 ms and logical convergence. ACK p95 787.4 ms, peer p95 1994.2 ms. This configuration had less headroom. [Raw larger-document report](evidence/sustained-larger-document.json).

### Authenticated frontend laboratory results

Lighthouse 13.9.1 ran desktop navigation tests against the production editor and selected frozen review with storage reset disabled to preserve authentication. The harness independently checked that the resulting views were authenticated, rather than the login page.

| View | Performance | Accessibility | Best practices | LCP | CLS | Total blocking time |
|---|---:|---:|---:|---:|---:|---:|
| Authenticated editor, eight requirements | 100 | 100 | 96 | 304.9 ms | 0.0039 | 0 ms |
| Authenticated frozen review | 100 | 100 | 96 | 275.8 ms | 0.0079 | 0 ms |

The CSP inspector issue reduced best practices to 96; the static shell allows Next.js inline hydration/style scripts. See [editor](evidence/lighthouse-editor.json), [review](evidence/lighthouse-review.json), [20 automation-to-DOM edits](evidence/frontend-performance.json) and [main-thread trace](evidence/authenticated-editor-trace.json). These are laboratory observations, not field INP.

The separate Next.js `--profile` build captured 41 editor-subtree React Profiler commits while executing 20 edits against 20 structured requirements: actual-duration p50 0.20 ms, p95 0.40 ms. Profiling instrumentation incurs overhead and measures subtree rendering rather than complete keystroke-to-paint latency. [React Profiler samples](evidence/react-profiler.json).

### Database query study

The MongoDB explain fixture contains 4,000 document records, 12,000 update records, 2,000 snapshot records and 2,000 review-decision records. It executes the same tenant-scoped queries before and after production-shaped compound indexes are created. The index comparison is based on actual execution statistics, with matched fixtures and query shapes.

| Query | Documents examined before | Documents examined after | Keys examined after | Returned |
|---|---:|---:|---:|---:|
| Project listing with UUID cursor | 4,000 | 25 | 25 | 25 |
| Update-log reconstruction interval | 12,000 | 60 | 60 | 60 |
| Latest compaction snapshot | 2,000 | 1 | 1 | 1 |
| Review decision lookup | 2,000 | 1 | 1 | 1 |
| Title search within project cursor | 4,000 | 25 | 25 | 25 |

The [raw study](evidence/database-explain.json) records plans, timing and storage overhead. Millisecond-scale execution durations do not establish a reliable latency speedup; examined-record counts are the mechanical result.

### Environment and resource context

AMD Ryzen 7 6800H, 16 logical processors, 15.26 GiB usable physical RAM, Docker budget 7.39 GiB. Preflight host available memory was 1.93 GiB with other services running. Initial Mongo/Redis samples 420/6.707 MiB; later dual smoke 445.9/6.984 MiB. Point-in-time samples are not stack peaks.

Later working sets: Next.js 97,685,504 bytes, gateway A 158,142,464, B 130,293,760; Mongo 452.7 MiB, Redis 4.43 MiB. [Process samples](evidence/host-process-sample.json) · [Container samples](evidence/container-resource-sample.ndjson). These separately sampled values are not a physical RAM accounting sum.

Fresh Compose builds from a clean public source tree also passed the [standalone](evidence/compose-browser.json) and [dual-browser](evidence/compose-dual-browser.json) workflows. Point-in-time standalone container memory was 258.3 MiB MongoDB, 106.3 MiB gateway and 43.3 MiB web. Dual-profile samples were 262.9 MiB MongoDB, 10.06 MiB Redis, 84.9/85.06 MiB gateways and 43.97 MiB web. [Standalone resource sample](evidence/compose-resource-sample.ndjson) · [Dual resource sample](evidence/compose-dual-resource-sample.ndjson).

MongoDB has 768 MiB container memory and a 0.25 GiB WiredTiger cache; Redis has 128 MiB container and 64 MiB configured dataset memory.

## Recovery, backup and operations

### Recover a lost acknowledgement or interrupted gateway

Before commit, retry with the original identity. After commit-before-ACK, the receipt returns its recorded sequence. After ACK-before-fanout, peers catch up from MongoDB. Interrupted snapshot/compaction transactions leave a reconstructible state. [Recovery runbook](docs/RECOVERY.md).

Ten configured process kills passed (two per boundary). Before-commit attempts had no receipt or ACK and recovered after 64.8/87.2 s of abandoned transaction cleanup; the [initial 15-second timeout](evidence/crash-boundaries-before-recovery-timeout-fix.json) is retained. Committed retries recovered the matching receipt, post-ACK faults had actually observed ACKs, and interrupted compaction/snapshot preserved the prior state. [Raw trials](evidence/crash-boundaries.json).

A separate active-collaboration experiment killed an independent gateway with SIGKILL, persisted another update through the surviving gateway, observed expired distributed presence after 14.76 s and restarted the killed process on its port. Fresh subscription caught up in 3.47 s and subsequent editing propagated normally. [Gateway restart and presence evidence](evidence/gateway-restart.json).

### Backup and restore

Create an isolated synthetic database with users, memberships, review, approval, baseline, feedback, snapshot and update tail. `mongodump` and `mongorestore` map to a fresh target; compare collection counts, canonical content, vector, hashes and role. Dump 0.469 s, restore 2.100 s. [Raw backup](evidence/backup-restore.json).

```mermaid
flowchart LR
    Source[(Synthetic source database)] --> Dump[mongodump compressed archive]
    Dump --> Restore[mongorestore namespace mapping]
    Restore --> Target[(Separate fresh database)]
    Source --> Reference[Counts, canonical hash, state vector]
    Target --> Verify[Reconstruct and verify records]
    Reference --> Verify
```

The fixture is quiescent. A production backup policy needs coordinated consistency, encrypted storage and independently established RTO/RPO. The one-member replica set does not demonstrate failover or disaster-recovery redundancy.

### Troubleshooting

| Symptom | Checks |
|---|---|
| `MongoServerSelectionError` | Verify the isolated MongoDB service, replica-set primary status, loopback port and credentials. The app requires a transaction-capable replica set. |
| Login rejected with 403 | Confirm the frontend origin exactly matches `CRM_WEB_ORIGIN`, including hostname and port. |
| 429 during repeated browser tests | Wait for the one-minute authentication attempt window or isolate independent test jobs. |
| WebSocket does not subscribe | Check session expiry, project membership, expected `Origin` and the gateway URL. The initial hello alone is not proof of document access. |
| Local changes visible but pending | Preserve the local browser state. Check connectivity and authorization. Wait for durable receipts before freezing a review. |
| Review approval rejected as stale | Reopen the current frozen review, read its exact snapshot/hash and use an independent authorized reviewer. |
| Redis disconnected | Verify MongoDB first. A subscribed peer should reconcile periodically. Redis does not contain the only copy of accepted edits. |
| Next.js assets unavailable offline | Visit the root shell and document while online so the service worker and IndexedDB initialize. Inspect service-worker and cache state. |
| Docker startup on occupied port | Confirm the specific project port mappings and use a different explicitly configured project port. Do not stop unrelated services. |

Inspect the project health endpoint, metadata sequence, receipt and watermark. Preserve pending local edits and reconcile missed notifications.

## Trade-offs and remaining limitations

Yjs convergence and workflow integrity are distinct. MongoDB is authoritative; Redis coordinates ephemeral notification. A single node supports transactions without providing database failover.

Reconstruction from snapshot and tail is straightforward and restart-safe but costs CPU and reads. A future sequence-indexed cache needs independent transaction and invalidation verification.

Receipt and snapshot retention require an explicit storage policy. Browser persistence has quota/crash limits, native text fields have selection-awareness limitations and the editor is not a rich-text engine.

The review policy requires one independent approver; regulated quorum, product variants, signatures and external notarization are outside the implemented invariant set.

Remaining validation gaps and actual results are in the [verification ledger](docs/VERIFICATION.md).

## Repository map and documentation

```text
app/                          Next.js routes, structured editor and interface
public/sw.js                  Safe offline shell and static asset caching
shared/document.ts            Canonical schema, CRDT blocks and comparison
shared/protocol.ts            Versioned control and binary frame contracts
server/auth.ts                Passwords, sessions and cookie primitives
server/domain.ts              Domain authorization, transactions and revision logic
server/gateway.ts             WebSocket, queues, Redis notifications and presence
server/index.ts               Express startup, validated REST endpoints
server/models.ts              Mongoose collections and indexes
server/faults.ts              Restricted deterministic crash boundaries
infra/                        Isolated development infrastructure and initialization
feasibility/                  Foundational real-service browser probe
tests/                        Domain, browser, protocol, performance and recovery experiments
evidence/                     Raw reports and actual application captures
docs/                         Engineering contracts and runbooks
scripts/                      Reproducible evidence and presentation tooling
compose.yml                   Single/dual containerized application
Dockerfile                    Pinned Node-based application images
```

Further technical material:

- [API contracts](docs/API.md)
- [Security and threat model](docs/SECURITY.md)
- [Recovery runbook](docs/RECOVERY.md)
- [Architecture decisions](docs/ARCHITECTURE.md)
- [Verification ledger](docs/VERIFICATION.md)
- [Public interface review](docs/INTERFACE.md)
- [Interview preparation](docs/INTERVIEW.md)
- [Third-party licensing](docs/THIRD_PARTY.md)
- [Raw evidence index](evidence/README.md)

## License

Application source code is licensed under the [MIT License](LICENSE). Separate dependency, MongoDB Community, Redis Community and presentation tooling licenses apply. Consult the [third-party notice](docs/THIRD_PARTY.md) for the actual components and distribution terms.




