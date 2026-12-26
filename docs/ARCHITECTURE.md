# Architecture decisions

## 1. Separate collaborative and authoritative workflow state

The Yjs document contains structured authorable requirements. Membership, approvals, reviews, baseline identities, comments and audit records remain under the authoritative service and are never embedded as user-writable CRDT values. Mutable draft convergence cannot confer a role or approval. The rejected alternative is keeping one mutable shared map for all application state, which would distribute trust decisions to untrusted clients and allow a content update to modify workflow metadata.

## 2. Append-only binary update log plus receipts

Store each accepted binary update and sequence in MongoDB, with a separate identity receipt. A journaled majority transaction couples update, receipt and metadata. This permits exact retransmission lookup and recoverability when a connection disappears after commit. A whole-document last-writer-wins storage approach loses independent concurrent operations. Redis-only delivery cannot prove content durability when notifications are dropped.

## 3. Snapshot reconstruction and compaction

Reconstruct on the authoritative path from the latest safe snapshot and its ordered tail. For validation, apply a candidate update to a newly reconstructed document. This reduces shared mutable in-memory state and makes gateway restart straightforward. It costs CPU and database reads as a log grows. Compaction creates a fully encoded snapshot with content hash and verified watermark inside a transaction. Cache reconstruction only if future evidence demonstrates that a sequence-keyed cache can preserve validation, invalidation and restart correctness.

## 4. Redis notification and presence only

Independent gateway processes share MongoDB. They publish a committed scope notice through Redis and independently read authoritative content. Missing pub/sub messages are expected and periodic polling reconciles them. Coalesce catch-up work so a burst cannot create redundant reconstruction for every notification. Presence has a scoped short TTL and is refreshed periodically. Do not place authoritative ACL or review state in the notification server.

## 5. Authorization ordering at the mutation boundary

An app-level ACL cache is insufficient for a revocation race. Mutations write the project membership record within the transaction, as does revocation. A conflict retries and checks fresh authority. Snapshot-only reads verify membership without mutating it. This design trades a small record write for a clear mutation ordering boundary. Frequent edits by the same actor can contend on the fence; the benchmark measures the actual behavior of the selected design.

## 6. Immutable exact-revision review

Freeze the logical content into a snapshot with schema version and SHA-256 hash. An independent reviewer supplies the snapshot identity and hash, and the service checks the current review version and actor's capability. A publication requires a matching durable approval and has one baseline per review. This rejects the model of one boolean approval flag on the mutable document, which would incorrectly approve later edits.

## 7. Structured plaintext controls

Technical requirements are authored as bounded native text fields with stable typed blocks, priority and order. The editor uses Y.Text for incremental insert/delete operations and a local-origin undo manager. Rich-text collaboration frameworks were evaluated. They would add rich-text schema, rendering and integration requirements outside the bounded structured plaintext domain. Native editor controls preserve ordinary input accessibility and avoid executable markup. Full character-position awareness and complex text selection continuity remain separate future improvements.

## 8. Static offline shell plus private server-rendered account route

The root page is a safe static shell that can be cached offline. Heavy editor client code loads lazily. Private application data is retrieved by authenticated API calls and intentionally scoped IndexedDB storage. A dynamic account Server Component exercises authenticated SSR and private caching. Caching a server-rendered authenticated workspace response indiscriminately would risk cross-account leakage or expose stale access decisions.

## 9. Small deployment surface

One Next.js web app, one Express gateway by default, one MongoDB replica-set member and optional Redis with a second gateway. Docker Compose uses bounded services and distinct volumes/networks. The topology targets local reproducibility, not production multi-region availability. No optional GraphQL API, storage service or microservice fleet was introduced.
