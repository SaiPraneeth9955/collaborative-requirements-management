# Third-party software

The source in this repository is distributed under the MIT license. The application depends on separate third-party components subject to their own license terms. The lockfile and generated software bill of materials are the authoritative inventory of package versions.

- Node.js, React, Next.js, TypeScript, Express, Mongoose, Yjs and its IndexedDB provider, ws, Zod and the Node Redis client have their own package licenses. Consult the SBOM and installed package licenses for the exact dependency tree.
- MongoDB Community Server 8.0.40 is provided under SSPL v1.0 by MongoDB. The Docker profile references the official `mongo` image. See [MongoDB Community licensing](https://www.mongodb.com/legal/licensing/community-edition).
- Redis Community Edition 7.4.12 is source-available under RSALv2 or SSPLv1. The profile uses `redis:7.4-alpine`. See [Redis distribution license terms](https://redis.io/legal/licenses/).
- Remotion is used only for rendering recorded demonstrations. Its license has its own separate terms. See [Remotion license](https://www.remotion.dev/license).

The development profile runs locally, on loopback or a private Compose network. The application does not sell or operate a public MongoDB or Redis hosting service. Redistribution and commercial service deployment require the operator to review all relevant license terms.
