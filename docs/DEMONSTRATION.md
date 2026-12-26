# Demonstration walkthrough

This is a recorded evidence walkthrough of the local application. The screenshots are captured from authenticated browser sessions using a real Next.js application, Express gateway and MongoDB replica set. The recorded demonstration does not require a publicly hosted collaboration backend.

1. **Open specification:** two independently authenticated users enter the same structured requirements document from their project library.
2. **Coauthor:** separate users insert and edit requirements while the gateway validates and durably acknowledges binary updates.
3. **Recover offline:** one browser loses connectivity, edits, reloads the cached shell and recovers its local document from IndexedDB.
4. **Converge:** reconnect, revalidate access and submit pending updates. Both browser replicas receive the committed content.
5. **Attach feedback:** comment on a requirement using its stable identity and relative-position anchor.
6. **Freeze and approve:** an immutable review captures a sequence and hash. The independent reviewer approves the selected revision.
7. **Publish:** create the baseline referencing that approved snapshot. Continue editing the working draft and inspect the structured comparison.
8. **Recovery and performance:** separately recorded test evidence demonstrates durable catch-up during Redis interruption and the repeated dual-gateway workload.

![Independent authors in the specification workspace](../evidence/screenshots/workspace.png)

![Offline editing after reload](../evidence/screenshots/offline.png)

![Published immutable snapshot](../evidence/screenshots/published-review.png)

The complete implementation runs locally with actual WebSocket services and an authenticated MongoDB replica set. See the [setup guide](../README.md#run-locally), [engineering briefing](../output/pdf/engineering-briefing.pdf) and [verification ledger](VERIFICATION.md) for measured behavior, recovery details and limitations.

## Recorded engineering demonstration

[View the 80.8-second demonstration video (MP4)](../output/video/engineering-demonstration.mp4). [Download the timed captions](../output/video/captions.vtt). The video was rendered at 1920×1080 from two actual independent browser recordings, with 12 caption intervals and a separately labeled benchmark evidence section. The full H.264 stream was decoded successfully and representative frames visually inspected.

![Actual two-gateway recording preview](../output/video/poster.png)
