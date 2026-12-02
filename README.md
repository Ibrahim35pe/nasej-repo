<!--
  NASEJ Node — repository documentation
  Keep this README aligned with the implementation in nasej-node.mjs.
-->

<div align="center">

# NASEJ Node

### A self-hostable, peer-synchronised naming and content network — built with Node.js

**Run a node. Publish names. Replicate signed records and website files across participating peers.**

<p>
  <a href="https://github.com/Ibrahim35pe/nasej-repo">
    <img alt="GitHub repository" src="https://img.shields.io/badge/GitHub-NASEJ%20Node-181717?style=for-the-badge&logo=github">
  </a>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white">
  <img alt="Zero third-party runtime dependencies" src="https://img.shields.io/badge/Runtime%20dependencies-zero-0A7F5A?style=for-the-badge">
  <img alt="Experimental software" src="https://img.shields.io/badge/Status-experimental-orange?style=for-the-badge">
</p>

<p>
  <a href="https://nasej-repo.vercel.app">Project deployment</a>
  ·
  <a href="https://github.com/Ibrahim35pe/nasej-repo/issues">Issues</a>
  ·
  <a href="#quick-start">Quick start</a>
  ·
  <a href="#api-overview">API</a>
</p>

</div>

---

## What is NASEJ Node?

**NASEJ Node** is the self-hostable node implementation for the experimental NASEJ naming network.

A node stores signed name records and content-addressed files, serves websites through HTTP, and exchanges records, files, peer information, and ownership-ledger data with other NASEJ nodes and compatible gateways.

The implementation is intentionally lightweight:

- Node.js runtime, with built-in modules.
- No third-party npm runtime packages.
- A single main implementation file: `nasej-node.mjs`.
- A browser-based interface for discovering, registering, managing, and opening names.
- Standalone operation or a serverless fetch-handler adapter.

> **Project status:** Experimental prototype. The code has not undergone an independent security audit and should not be treated as production-grade infrastructure.

## At a glance

| Area | Current implementation |
|---|---|
| Node runtime | Node.js 20 or newer |
| Main implementation | `nasej-node.mjs` |
| Runtime dependencies | No third-party npm packages |
| Name records | Owner-signed records with validation and expiry |
| Identity signatures | Ed25519-based signing and verification |
| File storage | Content-addressed blobs identified by SHA-256 |
| Peer communication | HTTP APIs, periodic synchronization, announcements, and peer discovery |
| Ownership ordering | A shared, hash-chained ledger coordinated by one sequencer per network |
| Local storage | JSON files; optional built-in SQLite when available |
| User interface | Full node website with Arabic interface text |
| Deployment styles | Long-running Node.js process or serverless fetch handler |

## Visual architecture

The diagram below shows the current node model. A node can be operated independently, but nodes participating in the same naming network follow the same ownership ledger.

```mermaid
flowchart TB
    U["Browser / NASEJ user interface"]

    subgraph NET["One NASEJ network"]
        G["Compatible gateway"]
        S["Sequencer<br/>orders ownership changes"]
        A["Node A<br/>records · blobs · website"]
        B["Node B<br/>records · blobs · website"]
        C["Node C<br/>records · blobs · website"]

        S -->|"ledger head + entries"| A
        S -->|"ledger head + entries"| B
        S -->|"ledger head + entries"| C

        A <-->|"peer sync"| B
        B <-->|"peer sync"| C
        C <-->|"peer sync"| A

        A <-->|"compatible HTTPS APIs"| G
        B <-->|"compatible HTTPS APIs"| G
    end

    U -->|"HTTPS request"| G
    U -->|"HTTPS request"| A
    U -->|"HTTPS request"| B

    classDef client fill:#eaf2ff,stroke:#3973c6,color:#17365d
    classDef authority fill:#fff1d6,stroke:#c58b22,color:#5c3b00
    classDef node fill:#e8f6ef,stroke:#27865a,color:#174b35
    class U client
    class S authority
    class A,B,C,G node
```

### Registration and replication flow

```mermaid
sequenceDiagram
    autonumber
    participant Owner as Owner's browser
    participant Node as Registration node
    participant Seq as Network sequencer
    participant Peers as Other nodes

    Owner->>Owner: Create and sign the name record
    Owner->>Node: Submit signed registration
    Node->>Node: Validate record and proof data
    Node->>Seq: Submit ownership change
    Seq->>Seq: Append ordered ledger entry
    Seq-->>Node: Accepted ledger position
    Node->>Peers: Push record and available site files
    Peers->>Peers: Verify and store received data
    Peers-->>Node: Sync results
    Node-->>Owner: Show registration and replication result
```

A peer that is temporarily unavailable can be retried through the node's synchronization/outbox flow. Replication is still dependent on reachable peers and on the behavior of the configured network services.

## What is implemented

### Names and ownership

- Register names through the node's `/register` page.
- Create and submit signed name records from the browser.
- Verify owner signatures and record data before accepting records.
- Resolve names and inspect their records.
- Transfer a name through a signed hand-off.
- Carry a verifiable chain of previous hand-offs; the current implementation bounds the chain to 20 links.
- Delete a name through an owner-signed deletion record (tombstone), which can be replicated so older copies do not simply reappear.
- Apply deterministic conflict handling using the shared ledger when the network sequencer has recorded the ownership change.

### Website files and content addressing

- Store website files as blobs addressed by their SHA-256 hash.
- Verify file bytes against the requested content hash.
- Replicate registered site files between participating nodes.
- Serve a name's content through the node's `/n/<name>/` route.
- Keep node data in a persistent local directory when the host supports persistent storage.

### Peer networking

- Configure peers manually with repeated `--peer` arguments or `NASEJ_PEERS`.
- Learn about other nodes from peer information and announcements.
- Announce a publicly reachable node to peers.
- Periodically pull records, ledger entries, and available content from known peers.
- Trigger an immediate synchronization with `POST /api/poke`.
- Check which known hosts currently report a copy of a name.

Peer discovery is bounded and is based on nodes that answer as compatible NASEJ services. It is not a universal peer-discovery protocol.

### Ownership ledger

The network can use a sequencer to place ownership changes—such as claims, transfers, and releases—in a shared order.

Ledger entries are hash-linked. Nodes verify the chain they receive and can obtain entries through peers that already hold them.

**Important:** this is a replicated, sequencer-ordered ledger, not a decentralised consensus protocol. Each network currently relies on one sequencer for ownership ordering. The ledger makes history changes detectable when they conflict with the chain already observed by nodes, but it does not remove the sequencer's authority or eliminate all trust assumptions.

### Market and listings

- Create signed listings and delisting notices.
- Push listing changes to known nodes and pull market updates during synchronization.
- Replicate buy/interest requests on a best-effort basis.

Market support is not uniform across every gateway. Buy requests do not currently have the same durable retry guarantee as the main registration outbox, and reading or clearing a request remains local to the node where it was handled.

### Full node website

Opening a node's base URL provides its website interface, including pages for:

- Home and name discovery
- Registration and file uploads
- Owned names
- Name details and host-copy checks
- Market listings
- Transfers
- Developer information
- Gateway information

The node is therefore more than a background synchronization process: it can also provide the user-facing site and name-serving endpoints.

## How names are opened today

A name is opened through a node or compatible gateway URL. The canonical route is:

```text
https://<node-host>/n/<name>/
```

The node can also provide a short name route on its own host, for example:

```text
https://<node-host>/<name>.nasej
```

The host in these examples is still an ordinary HTTPS hostname supplied by the hosting provider or operator.

> **DNS distinction:** NASEJ Node does not currently install a global DNS root, register a native public DNS suffix, or make a bare `name.nasej` address resolve in an unmodified browser. Native name entry would require a resolver, browser integration, operating-system integration, or another compatible access layer. The current implementation serves names through HTTPS nodes and gateways.

## Quick start

### Requirements

- Node.js 20 or newer.
- A terminal.
- Network access to the peers you want to synchronize with.

Node.js 22.5 or newer is recommended when you want to use the built-in `node:sqlite` storage option. On runtimes without that built-in module, the node falls back to file-based storage.

### Run locally

Clone the repository and start a node:

```bash
git clone https://github.com/Ibrahim35pe/nasej-repo.git
cd nasej-repo

node --version
node nasej-node.mjs --port 8787 --data ./data
```

Open the node in your browser:

```text
http://localhost:8787
```

Useful first checks:

```bash
curl http://localhost:8787/health
curl http://localhost:8787/api/node
curl http://localhost:8787/api/peers
```

The CLI uses the built-in seed list when no peers are supplied, unless default peers are disabled or the node is started as a sequencer.

### Register a name

1. Open the node's `/register` page.
2. Follow the browser registration flow and keep a secure backup of the owner's key.
3. Review the replication result shown by the node.
4. Confirm that the record is available from another trusted node before relying on a single-host copy.

Registration should not be treated as safely replicated just because one node accepted it. Keep the owner's key backup: losing the key can mean losing the ability to prove ownership.

## CLI options

The main executable accepts these options:

| Option | Purpose |
|---|---|
| `--port PORT` | Listening port. Defaults to `PORT` or `8787`. |
| `--data DIR` | Local data directory. Defaults to `NASEJ_DATA` or `./data`. |
| `--peer URL` | Add a peer. Repeat the option to add multiple peers. |
| `--interval SECONDS` | Synchronization interval. Defaults to 300 seconds; the runtime enforces a 60-second minimum. |
| `--public-url URL` | Public HTTPS address announced by this node. |
| `--read-only` | Disable local name registration. |
| `--once` | Synchronize once and exit. |
| `--sequencer` | Start this node in sequencer mode. A network should have only one active sequencer. |
| `--storage auto` | Use SQLite when the built-in module is available; otherwise use files. This is the CLI default. |
| `--storage file` | Use JSON files and a blobs directory. |
| `--storage sqlite` | Request built-in SQLite storage; unsupported runtimes fall back to files. |
| `--peers-file FILE` | Read additional peer URLs from a file. |
| `--no-default-peers` | Do not add the built-in seed peers automatically. |

Example with explicit peers and a public URL:

```bash
node nasej-node.mjs \
  --port 8787 \
  --data ./data \
  --public-url https://node.example.org \
  --peer https://nasej.pages.dev \
  --peer https://nasej-net-gw.pages.dev \
  --interval 300
```

### Environment variables

| Variable | Description |
|---|---|
| `PORT` | HTTP listening port. |
| `NASEJ_DATA` | Data directory. |
| `NASEJ_PEERS` | Comma-separated peer URL list. |
| `NASEJ_PUBLIC_URL` | Public URL announced by the node. |
| `NASEJ_STORAGE` | Storage mode: `auto`, `file`, or `sqlite`. |
| `NASEJ_LEDGER` | Sequencer/ledger URL used by follower nodes. Set to `none` to disable ledger synchronization. |

## Storage and persistence

The standalone CLI starts in automatic storage mode:

- **SQLite:** used when the runtime exposes the built-in `node:sqlite` module and the database can be opened.
- **File storage:** used when SQLite is unavailable or file mode is selected.

Keep the data directory on persistent storage. It contains the local node state, name records, ledger data, and content blobs.

Some free hosting plans can replace or erase their local filesystem when a service restarts or is redeployed. A node on ephemeral storage may need to rebuild its local copy from peers. Replication reduces dependence on one disk, but it is not a substitute for backups or persistent storage.

## Deployment

The repository includes starter configuration for several deployment styles:

| Platform / style | Repository files | Notes |
|---|---|---|
| Generic Node.js host / VPS | `nasej-node.mjs`, `Procfile` | Run a persistent Node.js process and attach persistent storage where possible. |
| Render | `render.yaml` | Declares a Node web service and seed peers. |
| Vercel | `vercel.json`, `api/index.mjs` | Uses the fetch-handler adapter. Serverless storage is temporary. |
| Netlify | `netlify.toml`, `netlify/functions/node.mjs` | Uses the fetch-handler adapter. Serverless storage is temporary. |
| Koyeb | `package.json` | The hosting notes describe using `npm start`. |

The deployment files are starter configurations, not proof that every provider configuration has been validated against its current production environment. Check the host's current Node.js version, function limits, public URL behavior, and storage persistence before relying on a deployment.

### Serverless adapter

The module exports `makeFetchHandler()` for platforms that expect a Fetch API handler:

```js
import { makeFetchHandler } from "./nasej-node.mjs";

const handle = makeFetchHandler({
  peers: [
    "https://nasej.pages.dev",
    "https://nasej-net-gw.pages.dev"
  ]
});

export default { fetch: handle };
```

The current adapter stores its working data under `/tmp/nasej-data` by default and re-synchronizes with peers after a cold start. Treat it as an ephemeral replica, not as a durable storage node.

## API overview

These are the main public node endpoints. The implementation contains additional routes for the web interface and management operations.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Basic health response. |
| `GET` | `/api/node` | Node identity, role, storage, registration, and sync information. |
| `GET` | `/api/peers` | Known peer information. |
| `GET` | `/api/names` | List available names. |
| `GET` | `/api/resolve/:name` | Resolve a name to its current record. |
| `GET` | `/api/record/:name` | Retrieve the name record. |
| `GET` | `/api/export` | Export signed records for synchronization. |
| `GET` / `PUT` | `/api/blob/:sha256` | Retrieve or store a content-addressed blob. |
| `POST` | `/api/register` | Submit a registration to the node. |
| `GET` | `/api/ledger` | Read a page of the ownership ledger. |
| `POST` | `/api/announce` | Announce a publicly reachable NASEJ node. |
| `POST` | `/api/poke` | Ask the node to start its own synchronization. |
| `GET` | `/api/holders/:name` | Check known hosts for a copy of a name. |
| `GET` | `/api/market/export` | Export node market updates. |
| `POST` | `/api/market/ingest` | Receive a market update from a peer. |

Example node information request:

```bash
curl https://<node-host>/api/node
```

The holder endpoint reports only the nodes and gateways this node currently knows and can contact. It is a live availability check, not proof that no other copy exists elsewhere.

## Security model and important limitations

Please read this section before deploying a public node.

1. **No independent security audit.** The implementation is experimental. Do not use it as the sole protection for valuable names, business-critical websites, or sensitive data.
2. **One sequencer per network.** Ownership ordering currently depends on a single configured sequencer. This is not permissionless decentralised consensus, and changing sequencers requires a deliberate network-level transition.
3. **Ledger limits.** A hash chain helps detect changes to history that conflict with a chain already observed by nodes. It cannot independently prove that the sequencer did not issue a misleading but internally valid ordering before other nodes mirrored it.
4. **Peer trust still matters.** Nodes validate the data they receive, but operators decide which network and peers to join. Peer reachability and replication are not guaranteed.
5. **Browser confirmation is not key encryption.** Where supported, WebAuthn/device verification is used as an additional confirmation step for risky actions. It does not encrypt the owner's key or protect a key copied from browser storage or a backup file.
6. **Keep key backups safe.** A signed ownership record proves control of its signing key; it does not recover a lost key.
7. **Serverless storage is temporary.** Data under `/tmp` can disappear after a cold start or instance replacement. Use a persistent host for a durable node.
8. **Market support varies.** The separate Cloudflare gateways do not provide the same node-to-node market synchronization endpoints. Some market request operations remain local or best-effort.
9. **No native DNS resolution yet.** A node-hosted HTTPS URL is required unless a separate resolver or browser/OS integration is installed.
10. **Some name types have limits.** Node-hosted `REDIRECT` names use HTTPS targets; `PROXY` names are not supported by the node implementation.

These are current implementation boundaries, not promises about future behavior.

## Tests

The repository contains 18 standalone test files covering areas such as:

- Name registration, synchronization, deletion, and transfer proofs
- Ledger replication and peer announcements
- Market synchronization and immediate sync triggers
- Gateway behavior, redirects, and content downloads
- Portable hosting, auto-host detection, trusted views, and UI behavior

There is currently no `npm test` script in `package.json`. Run an individual test with:

```bash
node test-sync.mjs
```

Or run all standalone test files sequentially from the repository root:

```bash
for test in test-*.mjs; do
  echo "== $test"
  node "$test" || exit 1
done
```

A test file being present does not mean the complete suite has passed on your machine or on every hosting provider. Run the tests in the target environment and review their output before deployment.

## Repository layout

```text
nasej-repo/
├── nasej-node.mjs              # Main node, HTTP API, UI, sync, storage
├── api/
│   └── index.mjs               # Vercel-style fetch adapter
├── netlify/
│   └── functions/node.mjs      # Netlify fetch adapter
├── netlify.toml                # Netlify configuration
├── vercel.json                 # Vercel routing
├── render.yaml                 # Render service definition
├── Procfile                    # Process-based host start command
├── HOSTING.txt                 # Hosting notes
├── package.json                # Runtime metadata and start script
└── test-*.mjs                  # Standalone test programs
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow, bug-reporting guidance, test instructions, and pull request checklist.

Issues, bug reports, test results, and focused pull requests are welcome.

When reporting a problem, include:

- Node.js version and hosting environment
- The command and relevant environment variables (remove secrets)
- The affected endpoint or test file
- Relevant logs with private keys, tokens, and personal data removed

For code changes, keep the change focused and run the relevant standalone tests. Please do not post private owner keys or registration backups in issues or pull requests.

## License

NASEJ Node is distributed under the **MIT License**. See the full terms in [LICENSE](LICENSE).

---

<div align="center">

**NASEJ Node** · Experimental open-source infrastructure

[Repository](https://github.com/Ibrahim35pe/nasej-repo) · [Issues](https://github.com/Ibrahim35pe/nasej-repo/issues)

</div>
