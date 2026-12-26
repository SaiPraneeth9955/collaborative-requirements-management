# Verification ledger

This records evidence at the currently checked source revision. A checked fixture does not establish arbitrary production reliability. Raw observations, including failures, are retained.

| Area | Status | Evidence / boundary |
|---|---|---|
| Environment, supported stack, authenticated replica set | Verified foundational fixture | [Environment](../evidence/feasibility-environment.json), [probe](../evidence/feasibility-result.json); one-member replica set |
| Structured Yjs operations and concurrent editing | Verified for tested content | [Domain integration](../evidence/domain-integration.json), [Chromium](../evidence/browser-smoke.json), [Firefox](../evidence/browser-firefox.json), [WebKit](../evidence/browser-webkit.json) |
| Durable Mongo update receipts and sequence transactions | Verified | Real MongoDB integration; duplicate identity and authorization fence checks |
| Offline reload and reconnect | Verified Chromium / Firefox / WebKit fixtures | [Original Firefox failure](../evidence/browser-firefox-before-reconnect-fix.json), [Firefox regression](../evidence/browser-firefox.json); browser outbox quota/crash limits remain |
| Snapshot reconstruction / compaction | Verified functional and interrupted transactions | [Real MongoDB integration](../evidence/domain-integration.json), [actual process-kill trials](../evidence/crash-boundaries.json) |
| Two gateway Redis propagation and outage | Verified independent browser bindings and real protocol smoke | [Browser dual gateway](../evidence/browser-dual-gateway.json), [Dual gateway](../evidence/dual-gateway.json), [repeated dual](../evidence/sustained-dual.json) |
| Tenant authorization / revocation | Verified domain and all three browser offline fixtures | Real integration race trials, offline revoked update rejected and local content retained |
| Comments and immutable review | Verified for tested item-level anchors | [Domain](../evidence/domain-integration.json), browser workflow; arbitrary text selection anchors and richer reply UI not implemented |
| Approval and published baseline | Verified | Independent reviewer, substituted hash, superseded review and stable baseline checks |
| REST / WebSocket contracts | 45 targeted actual REST/WS checks passed | [Contract checks](../evidence/contracts.json), including upgrade 401/429 and bounded flooding closure. Broader negative combinations remain additional coverage. |
| Database indexes and backup restoration | Verified synthetic fixtures | [Explain](../evidence/database-explain.json), [backup](../evidence/backup-restore.json) |
| Product interface and visual implementation | Reviewed | [Interface](INTERFACE.md); desktop and narrow screenshots inspected, fixes applied |
| Responsive and accessible workflows | Verified selected checks | Six viewport widths and axe editor/review scans in Chromium, Firefox and WebKit recorded. Manual keyboard and accessibility-tree checks in Chromium, Firefox and WebKit; final dual Chromium fixture also passes. No full WCAG conformance assertion. |
| Authenticated frontend performance | Verified production laboratory navigation and separate React profiling | [Authenticated Lighthouse and trace report](../evidence/frontend-performance.json), [React Profiler](../evidence/react-profiler.json): editor/review performance 100, accessibility 100, best practices 96; no field INP claim |
| Seeded convergence | Verified 30 permutations | [Thirty seeded in-memory trials](../evidence/convergence-study.json), independent reference and snapshot reconstruction; real service failure studies are separate |
| Crash boundary and sustained workload | Repeated workloads and 10/10 crash trials verified | [Standalone](../evidence/sustained-standalone.json), [dual](../evidence/sustained-dual.json), [crash trials](../evidence/crash-boundaries.json), [initial fault timeout](../evidence/crash-boundaries-before-recovery-timeout-fix.json). 10 s warmup, 30 s measurement, 3 repetitions per client level. |
| Documentation and presentation | Verified briefing and demonstration | [8-page PDF](../output/pdf/engineering-briefing.pdf), [80.8-second actual browser video](../output/video/engineering-demonstration.mp4), [presentation verification](../evidence/presentation-verification.json) |
| Security and supply chain | npm audit reported zero vulnerabilities, Trivy reported zero runtime dependency findings and Gitleaks reported zero findings | [Threat model](SECURITY.md), [npm audit](../evidence/final-npm-audit.json), [secret scan](../evidence/gitleaks.json), [SBOM](../evidence/sbom.cdx.json), [Trivy runtime dependencies](../evidence/trivy-fs.json) |
| Evidence and CI | Reproducible local build and executable workflow | [Fresh standalone Compose](../evidence/compose-browser.json), [dual Compose browser smoke](../evidence/compose-dual-browser.json), [relative link check script](../scripts/check-doc-links.mjs), [workflow](../.github/workflows/verify.yml); remote run status is shown by the README workflow badge |

## Remaining engineering limitations

- Browser persistence uses y-indexeddb plus local pending identity storage. Coordination under abrupt storage failure, account switching and quota exhaustion needs a more robust transactional outbox and deeper fault tests.
- The local replica set is a single MongoDB member. Availability under replica loss and distributed infrastructure failover are outside verified behavior.
- The structured editor uses native plain-text fields and item-level presence. Exact character cursors and rich-text markup are outside the implemented domain.
- The principal measured workloads use small documents at one edit per client per second. A separate 70-requirement, 60-second measurement showed lag (580/600 all-peer visible at its boundary), preserved in raw evidence. Broader saturation and reconnection distributions remain outside the measured scope.
- Additional production security hardening, comprehensive adversarial CRDT fuzzing, strict CSP, distributed rate limiting and independent assistive-technology testing are outstanding.


## Verified sustained and crash evidence

- 18 principal workload runs, three repetitions at each 2/5/10 client count under standalone and dual profiles. The standalone ten-client level had 899/900 acknowledged and 880/900 all-peer visible at measurement-end; the later drain recovered all samples. The dual ten-client level had 900/900 accepted and visible at measurement-end.
- Ten actual gateway process-kill trials passed across five boundaries, including both snapshot and compaction transaction interruption. The first precommit attempt's shorter recovery timer expired, preserved in its own report; the longer observed windows were approximately 65 and 87 seconds for abandoned transaction recovery. No durable acknowledgement occurred before commit.
- Final isolated backup dump/restore 468.9 ms / 2099.9 ms, verifying the restored fixture logically. The selected query explain tests record document and index examined counts.
- The larger 70-block run recovered all 600 operations, with 580 visible by the 60-second measurement boundary. The 429 ms later drain and all-peer p95 of 1994.2 ms are preserved in the [larger-document report](../evidence/sustained-larger-document.json).
- An independent live gateway was killed with SIGKILL and restarted, with an observed presence expiry after 14.76 seconds and restart/catch-up in 3.47 seconds. [Gateway restart](../evidence/gateway-restart.json).

## Release acceptance ledger

| Gate | Verified outcome or scoped limitation |
|---|---|
| A — Environment / dependency feasibility | Actual host preflight, authenticated MongoDB and Redis, transactions, and fresh Compose production build from a clean source tree. |
| B — Structured editor / CRDT | Actual independent browser authoring, reorder, undo and redo; plaintext block schema and Yjs logical convergence. |
| C — Durable persistence | Journaled majority commits, scoped receipts, sequence assignment, retransmission and process boundary tests. |
| D — Offline | Offline reload and reconnect in Chromium, Firefox and WebKit; permission revocation preserves the local draft and rejects authorization. Storage-failure outbox coordination remains a limitation. |
| E — Snapshot and compaction | Verified snapshot hash, reconstruction, covered update removal, actual interrupted transactions and safe retry. |
| F — Redis dual-gateway | Independent real browser endpoints, cross-process notifications, durable catch-up with Redis paused, abrupt process death and presence expiry. |
| G — Authorization | Tenant isolation, membership mutation fence, five repeated races, live/offline revocation, validated session and origin boundaries. |
| H — Feedback and reviews | Relative-position anchors, orphan handling, resolution, immutable snapshots and revision compare. |
| I — Publication | Independent approval, exact identity/hash, stale revision rejection, changes-requested transition and unique baseline. |
| J — Contracts | 45 targeted deployed API/WS cases; exhaustive generated contracts remain additional coverage. |
| K — Data optimization and recovery | Real Mongo explain before/after and isolated fresh namespace restore with canonical state and hashes verified. |
| L — Interface rationale | Document-first composition with local outline, inline feedback, revision reading and access management; actual desktop/mobile inspection. |
| M — Functional responsive accessibility | Six widths, three browser engines, keyboard edit and approval, assistive tree and axe. Full screen-reader/WCAG conformance not claimed. |
| N — Frontend performance | Authenticated final editor/review Lighthouse, main-thread trace and separate production React profiler. Field INP unmeasured. |
| O — Convergence | 30 seeded in-memory trials with independent reference, shuffled duplicates and snapshot reconstruction; real-service fault tests separate. |
| P — Process safety and sustained workloads | Ten repeated crash-boundary trials; 18 principal 30-second runs; one larger 60-second measured run, adverse queue baseline preserved. No arbitrary saturation claim. |
| Q — Documentation | Substantive main README, actual application states, 13 Mermaid renders, setup, measured evidence, architecture/contracts and limitations. |
| R — Presentation | Eight-page briefing and 80.8-second H.264 recording, actual browser footage, 12 timed captions, all PDF pages inspected and representative video frames reviewed. |
| S — Evidence and public boundary | SHA-256 manifest, public-tree scan, npm audit, SBOM, Gitleaks and relative-link checks. |
| T — Regression and CI | Local reproducibility and production build; the pinned GitHub Actions workflow reports the actual remote verification status. |



