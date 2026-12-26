# Recovery and operational runbook

## Correctness hierarchy

1. The authenticated MongoDB replica set is authoritative. Inspect the document sequence, snapshot watermark and update receipt before deciding that an accepted update disappeared.
2. Mutable draft reconstruction starts from a verified compaction snapshot and applies the ordered tail. A frozen review snapshot is independently retained.
3. A durable acknowledgement references a transaction result and receipt. WebSocket transmission itself is best effort.
4. Redis can be stopped or restarted without invalidating MongoDB records. Reconciliation queries recover missed notifications.
5. IndexedDB retains locally synchronized draft data, including offline changes. Local pending work is not durably acknowledged until the backend accepts it.

## Browser interruption

Keep the document's local state if you experience a disconnection. Wait for the next connection attempt or reload the already cached shell. The editor hydrates from a user/tenant/document-scoped IndexedDB database. The gateway reauthenticates the session and verifies project membership on a new subscription. Stable pending update identities are submitted after state-vector exchange. If access was revoked, the backend rejects updates and the client shows the access error. Do not assume remotely stored or offline local information can be forcibly removed from an unavailable device.

## Gateway failure and acknowledgement loss

Use the same update ID, actor and original update bytes after reconnecting. A before-commit interruption leaves no successful receipt; retry can insert the update. An after-commit-before-ack interruption leaves the receipt and assigned sequence; retry returns the existing sequence with a duplicate flag. An acknowledgement followed by a gateway crash still has the durable record. The peer gateway independently catches up from MongoDB. Do not assign another identity to the same pending request merely because a socket timed out.

Fault boundary script (local environment only):

```powershell
node --env-file=.env.feasibility --import tsx tests/crash-boundaries.ts
```

The script starts an isolated test-only gateway on port 27484, targets one identity at a time, captures the fault boundary marker and process exit, records whether an acknowledgement arrived, then inspects the authoritative database. It tests actual before-commit, after-commit, after-ack-before-broadcast, during-snapshot and during-compaction failures, then reconnects through the normal gateway. It never stops unrelated running services. Inspect `evidence/crash-boundaries.json` for the observed trial outcomes.

## Redis interruption

Verify that the primary MongoDB replica set is healthy. A connected editor's updates can persist without Redis. The Redis subscriber has no durable replay capability. Gateways poll authorized sequences and periodically reconcile missed updates. A bounded presence lease may expire while Redis is offline. During the failure the local participant list is the available fallback. Recovery of Redis notification delivery accelerates synchronization but does not certify that intermediate notifications were received.

The dual gateway harness pauses and resumes only the project-specific `crm-feasibility-redis-1` container while two authenticated connections are active. It tests received peer state, not publication alone. Do not apply this fault operation to a shared or unrelated instance.

## Compaction interruption

Compaction produces a new full snapshot, verifies its canonical hash in a fresh Yjs document, advances the watermark and deletes covered records in a MongoDB transaction. A killed process before the commit must leave the prior watermark and reconstructible update log. If the transaction did commit, the new snapshot covers the removed updates. Review snapshots and update receipts are retained. Retrying when the current watermark already equals the document sequence is safe.

## Backup and restore

The automated fixture creates a dedicated source database, a tenant, users, memberships, document, updates, preview comment, frozen review, decision, baseline, compaction snapshot and update tail. It makes a compressed `mongodump` archive inside the isolated MongoDB container and uses `mongorestore --nsFrom ... --nsTo ...` to restore into a new database. It never uses `--drop` and preserves source data. A normal operator should label backups, restrict their permissions and verify secure storage outside the application process.

```powershell
node --env-file=.env.feasibility --import tsx tests/backup-restore.ts
```

The resulting evidence compares collection counts, canonical content, state vectors, review/decision/baseline hashes and reviewer role. The test uses a quiescent synthetic fixture and measures real dump/restore duration. The test databases and archive are retained as isolated artifacts unless explicitly authorized for removal. Real backup policy must address concurrent writes, replication topology and external retention. A single replica-set member cannot demonstrate failover, multi-region availability or complete business continuity.

## Local infrastructure recovery

`docker compose --env-file .env.feasibility -f infra/compose.feasibility.yml ps` identifies only the project-specific services. `infra/setup-local.ps1` reuses the existing volumes and initializes only the configured local replica set and user. Avoid changing volume contents or deleting a container/database to solve a password problem. If local credentials changed, authenticate with the existing administrative credentials and perform an explicit credential rotation. The app port and browser origin must use the same localhost host convention for session cookies.

For containerized mode, use `docker compose ps`, `docker compose logs gateway` and the gateway health endpoint. Do not use `down -v` unless the environment is intentionally disposable and data deletion has been authorized.
