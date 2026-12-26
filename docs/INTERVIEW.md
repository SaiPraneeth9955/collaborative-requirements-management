# Engineering interview guide

## Architecture

**Why a CRDT instead of last-write-wins?** Independent users can insert and delete text or create blocks while disconnected. A Yjs update conveys causal replicated structures. Applying compatible updates in arbitrary order converges on equivalent logical content. Last-write-wins of a whole specification would discard independent edits. CRDT convergence alone does not resolve business semantic conflicts or approve a revision.

**Why MongoDB?** The application needs self-contained domain records, binary update storage and transactional changes across update identity, sequence and document metadata. MongoDB with an authenticated single-node replica set supports the required transactions in a constrained local deployment. Mongoose schemas and explicit compound indexes express record invariants. One member offers transaction semantics but not member failover.

**Why Redis if MongoDB is authoritative?** Redis pub/sub makes cross-process notification inexpensive. Notifications are ephemeral and may be missed. Each gateway queries the durable sequence independently and periodically reconciles connected clients. A Redis outage delays propagation without invalidating committed updates. Presence is short-lived and can be represented as TTL leases.

## JavaScript and Node.js

**How does the event loop affect collaboration?** WebSocket network callbacks and asynchronous database operations share the Node execution environment. Long synchronous CRDT reconstruction or validation can delay unrelated connections. Per-connection bounded promise queues prevent uncontrolled admission; coalescing catch-up avoids doing redundant reconstruction work for each notification. The workload experiment exposed queue saturation at ten clients and measured an optimized version under equivalent offered rates.

**What does `await withTransaction()` mean?** The operation resolves when the driver completes the transaction, or fails if it cannot commit. The server does not acknowledge solely because a frame entered a queue. The transaction uses majority acknowledgement and journaling. Transient conflicts may cause the transaction callback to retry, so its external side effects are kept outside the callback.

**Why use TypeScript and Zod?** TypeScript checks application and model contracts statically, but network and stored content are untrusted runtime values. Zod validates canonical content, protocol messages and route-level input. Mongoose enforces explicit collection schemas and indexes. Runtime validation is required even if generated client types are accurate.

## React, Next.js and browser persistence

**How is editor state separated?** A Y.Doc and undo manager represent the collaborative local replica. React state represents the canonical visible block list, selected revision, feedback and status. Local transactions generate CRDT updates, and remote updates have a separate origin. The local undo manager tracks local origins. The durable state indicator is driven by server acknowledgements rather than local rendering.

**Where do Server Components help?** The root shell is safe to prerender and cache for offline use. The account route dynamically renders authenticated identity and accessible workspaces using private server-side requests with `no-store`. Interactive collaboration is a lazy client component, because WebSocket, IndexedDB and editable content require browser APIs. SSR cannot replace authoritative backend permission checks.

**What is hydration?** The browser binds client behavior to the server-produced shell. Browser-specific document hydration occurs after mount rather than during static rendering. The editor waits for its IndexedDB provider to restore local state before starting collaboration. This avoids assuming fresh network state when the local replica has pending changes.

**Why IndexedDB and a service worker?** IndexedDB persists explicit per-user, tenant and document replicas. The service worker caches the known public shell and safe static assets, not authenticated API responses. A cached account selection helps locate an offline draft but does not grant backend permission. On reconnect, authoritative session and membership checks still apply.

**What about cursor preservation?** The native input adapter generates minimal contiguous text changes and Yjs merges operations. Current presence is requirement-level, not a character-range cursor implementation. Concurrent controlled input selection continuity under adversarial interleavings remains a separate performance/usability concern.

## Protocol and distributed consistency

**What is a state vector?** It compactly describes replica clocks known to a Yjs document. A peer can calculate encoded state differences relative to that knowledge. This is different from the server sequence, which describes durable record ordering, and different from a review version, which identifies workflow revisions.

**Why store update receipts separately?** Yjs duplicate application is logically idempotent, but a retrans transmitted through the application could cause duplicate durable rows without unique update identities. The receipt binds identity to actor, byte hash and sequence. After compaction removes the binary update, the identity still returns the original acknowledgement.

**What happens when an acknowledgement is lost?** Retry the same identity and bytes. Before-commit loss produces no receipt, and the update may be accepted on retry. After-commit loss leaves a receipt and original sequence. A different payload or actor with the same identity produces a conflict. Exactly-once network delivery is not assumed.

**How is compaction safe?** The service reconstructs the observed sequence, creates a complete encoded snapshot, verifies its canonical hash in a fresh replica, advances the watermark and deletes covered rows inside a transaction. Independently frozen review snapshots and receipt identities remain. If a concurrent update changes the metadata, the transaction conflict causes retry.

**Why is a Redis reconnect insufficient?** Pub/sub does not persist missed messages. The gateway independently polls authoritative sequences. Its state-vector synchronization and reconnect process recover durable content even if a notification never arrived.

## Authentication and authorization

**Why scrypt and random session tokens?** A salted key derivation slows password guessing and prevents equal passwords from producing identical stored hashes. The server stores session-token hashes rather than raw bearer tokens. Cookies are HttpOnly and SameSite Strict, and mutating requests require a CSRF token and an allowed origin. The WS upgrade also checks the browser origin and session.

**How does revocation race an update?** Both mutation authorization and revocation write the same membership record inside their respective transactions. The update transaction also changes the document sequence and persists receipt and bytes. A conflict retries using current authority. A mutation that commits before revocation was authorized at its ordering boundary; an unauthorized new mutation after revocation cannot commit. Pure reads use authoritative transaction snapshots.

**Why not put ACLs in Yjs?** Clients control the collaborative update input. They can create arbitrary CRDT operations. Allowing client-writable content to define authorities or review decisions would cross a trust boundary. Permissions and workflow reside in validated server-controlled domain records.

**What is the XSS surface?** The editor renders plaintext through React and native controls. The schema does not permit executable HTML. Input size and root structure are bounded, but comprehensive adversarial CRDT resource fuzzing and strict Next-compatible CSP enforcement remain further hardening work.

## Review correctness

**What makes review approval immutable?** The server creates a snapshot at a known authoritative sequence and hashes a versioned canonical logical representation. A decision binds to the exact review version, snapshot identity and hash and requires a different reviewer. Publishing checks the matching approval and creates a unique baseline pointing to the snapshot. Later edits modify only the draft.

**Is the hash a signature?** No. It is a deterministic content-integrity identifier. It does not authenticate an external signer, provide an external timestamp or establish legal notarization. Identity and authorization are recorded by the application service.

**How do comments survive changes?** A comment records the requirement UUID and an encoded Yjs relative position on its title type. The server resolves it against the authoritative document. Position deletion or type replacement is explicitly orphaned; a reused identifier cannot silently attach feedback to another type. The implementation anchors to a requirement item, not an arbitrary selected text span.

## Testing and performance

**What did the seeded study measure?** Thirty deterministic permutations with independent 2, 5 and 10 client replicas. They performed concurrent text insert/delete, structured insert/delete and rank changes while partitioned. Each received a shuffled full update set and duplicates. The study compared canonical logical content and decoded state vectors against a fresh merged reference. It is separate from real-service failure tests.

**What is the sustained benchmark's endpoint?** It measures acceptance and all-peer visibility from real WebSocket clients. It separately records submitted, acknowledged and peer-visible operations at the measurement boundary, and any later drain. Redis publication does not count as peer visibility. Each sample includes the workload and client count; percentiles must be interpreted with their sample counts.

**Why compare documents examined?** Query duration at small fixtures can vary by millisecond-scale system noise. Explain execution statistics show whether the compound indexes avoid scanning unrelated tenants and project rows. The actual experiment records plans, examined documents, keys, returned rows and storage overhead.

**What would you improve next?** Verify larger-document editing and selection latency with controlled traces, introduce a robust coordinated IndexedDB outbox and test storage failure, profile a verified sequence-keyed reconstruction cache, add strict CSP and distributed rate limits, and expand negative contract and adversarial CRDT testing. Production availability would need a real multi-member database topology, careful rollout, encrypted backups and independent operational testing. Those are future improvements, distinct from the local verified mechanisms.
