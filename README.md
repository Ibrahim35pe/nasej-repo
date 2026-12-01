<div align="center">

# NASEJ
### An Open Experiment in Independent Names & Distributed Hosting

**A network prototype built around signed name records, content-addressed files, and independently operated nodes.**

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20dependencies-0-2563eb)](package.json)
[![Prototype](https://img.shields.io/badge/status-prototype%20v0.1-orange)](#project-status)
[![JavaScript](https://img.shields.io/badge/language-JavaScript-f7df1e?logo=javascript&logoColor=111)](nasej-node.mjs)

[Repository](https://github.com/Ibrahim35pe/nasej-repo) · [Project website](https://nasej-repo.vercel.app) · [Issues](https://github.com/Ibrahim35pe/nasej-repo/issues)

</div>

> **Project status — experimental prototype.** NASEJ currently has a working Node.js node implementation and early hosting adapters. It is not yet a complete browser-native naming system, an independent global DNS root, or a security-audited production network. This README documents the code that exists today and separates it from future goals.

---

## Contents

- [1. What is NASEJ?](#1-what-is-nasej)
- [2. Project status](#2-project-status)
- [3. Network architecture](#3-network-architecture)
- [4. Name registration and verification](#4-name-registration-and-verification)
- [5. Ownership and conflict resolution](#5-ownership-and-conflict-resolution)
- [6. Name types and content limits](#6-name-types-and-content-limits)
- [7. Quick start](#7-quick-start)
- [8. Android and Termux](#8-android-and-termux)
- [9. Configuration](#9-configuration)
- [10. HTTP API reference](#10-http-api-reference)
- [11. Peer synchronization](#11-peer-synchronization)
- [12. Data storage](#12-data-storage)
- [13. Deployment templates](#13-deployment-templates)
- [14. Security model and known limitations](#14-security-model-and-known-limitations)
- [15. Repository structure](#15-repository-structure)
- [16. Developer reference](#16-developer-reference)
- [17. العربية](#17-العربية)

---

## 1. What is NASEJ?

NASEJ is an open technical experiment exploring a distributed way to register and resolve names without relying on one central registry operator for every record.

In the current prototype, a name is represented by a signed record. Nodes store records, verify their cryptographic proofs, serve the associated content, and synchronize with other nodes or gateways through HTTP.

The project is built around five ideas:

1. **Independent nodes** — different operators can run their own NASEJ node.
2. **Cryptographic ownership** — name records are signed using Ed25519 keys.
3. **Verifiable content** — files are addressed and checked by SHA-256 hashes.
4. **Peer synchronization** — nodes exchange records and missing file data.
5. **Portable operation** — the Node.js implementation can run on a server or a phone using Termux.

The current runtime is deliberately small: Node.js 20 or newer, built-in Node.js modules, and no third-party npm runtime dependencies.

## 2. Project status

The table distinguishes implemented behavior from capabilities that are not present in this repository yet.

| Area | Current state |
|---|---|
| Node.js name node | Implemented prototype |
| Ed25519 record verification | Implemented |
| SHA-256 content addressing | Implemented |
| SITE, REDIRECT, BUNDLE and PACK records | Implemented with validation rules |
| Local JSON and blob storage | Implemented |
| Manual peer configuration | Implemented |
| Peer export and synchronization | Implemented |
| HTTP name and API routes | Implemented |
| Serverless fetch adapter | Implemented; temporary storage and read-only by default |
| Render, Koyeb, Vercel and Netlify configuration | Templates exist; hosting notes say real-provider deployment is untested |
| Automatic peer discovery | Not implemented |
| Synchronized deletion and revocation | Not implemented |
| Native browser resolution of .nasej names | Not implemented by this repository |
| A complete independent global naming root | Not implemented |
| Security audit | Not completed |

## 3. Network architecture

### 3.1 Current node topology

This diagram describes how the current node can communicate with manually configured peers. It does not represent automatic peer discovery or a global root.

~~~mermaid
flowchart TB
    CLIENT["Visitor / Application"]
    NODE["NASEJ Node"]
    HTTP["HTTP Interface"]
    RECORDS["Signed Name Records"]
    BLOBS["SHA-256 Blob Store"]
    DATA[("Persistent Local Data")]
    PEER_A["Configured Peer A"]
    PEER_B["Configured Peer B"]
    GATEWAY["Existing NASEJ Gateway"]

    CLIENT --> HTTP
    HTTP --> NODE
    NODE --> RECORDS
    NODE --> BLOBS
    RECORDS --> DATA
    BLOBS --> DATA
    NODE <--> PEER_A
    NODE <--> PEER_B
    NODE <--> GATEWAY
~~~

### 3.2 Request path

When a client opens a name through a node URL, the node looks up the record and serves the content according to its record type.

~~~mermaid
flowchart TD
    A["Client requests /n/name/"] --> B["NASEJ HTTP node"]
    B --> C{"Live record exists?"}
    C -- No --> D["Return 404"]
    C -- Yes --> E{"Record type"}
    E -- SITE --> F["Serve HTML"]
    E -- REDIRECT --> G["Show external HTTPS target"]
    E -- BUNDLE --> H["Resolve file in stored bundle"]
    E -- PACK --> I["Read file blob by SHA-256"]
    I --> J["Verify / retrieve stored bytes"]
    F --> K["Return response"]
    G --> K
    H --> K
    J --> K
~~~

The current URL pattern is a node or gateway URL followed by /n/<name>/. Directly entering name.nasej into an ordinary browser is not supported by this node alone.

### 3.3 Design principles

- A node validates imported records instead of trusting the peer that sent them.
- A file hash identifies the expected bytes; a peer cannot silently substitute different content without failing verification.
- Conflict resolution is deterministic so nodes can converge after they exchange records.
- Node operators choose which peers they trust enough to synchronize with.

## 4. Name registration and verification

A registration request must carry a valid signed record. The node checks the name, record type, value, timestamp, content hash, owner signature, optional metadata signature, and any hand-off proof.

~~~mermaid
flowchart TD
    A["Registration request"] --> B["Validate label and reserved names"]
    B --> C["Validate record type and value size"]
    C --> D["Check timestamp and expiry"]
    D --> E["Calculate SHA-256 of value"]
    E --> F["Verify Ed25519 owner signature"]
    F --> G["Validate optional metadata signature"]
    G --> H["Validate optional ownership hand-off"]
    H --> I["Verify proof of work"]
    I --> J{"All required checks pass?"}
    J -- No --> K["Reject request"]
    J -- Yes --> L["Apply conflict-resolution rules"]
    L --> M["Persist accepted record"]
~~~

### Current verification rules

- The label must follow the node's name format and must not be reserved.
- The record type must be one of SITE, REDIRECT, BUNDLE, or PACK.
- The value must be a non-empty string and no larger than 500,000 UTF-8 bytes.
- The value hash is recalculated using SHA-256.
- The owner signature is verified with Ed25519.
- Optional metadata is normalized and its signature is checked when metadata is present.
- A valid hand-off proof is checked against the old and new owner keys.
- The signed timestamp cannot be more than ten minutes in the future and must not be expired.
- Expiry is derived from the signed timestamp: one year.

### Proof of work

The registration endpoint requires a nonce whose SHA-256 result for the signed registration message plus the nonce begins with 0000. The nonce is limited to a numeric string of up to 12 digits.

This is a prototype-level admission check, not a complete distributed anti-spam or identity system.

## 5. Ownership and conflict resolution

The node uses deterministic rules when it sees more than one valid record for the same name.

~~~mermaid
flowchart TD
    A["Incoming valid record"] --> B{"Same owner as local record?"}
    B -- Yes --> C{"Incoming signed time is newer?"}
    C -- Yes --> U["Accept incoming record"]
    C -- No --> K["Keep local record"]
    B -- No --> D{"Valid hand-off from current owner?"}
    D -- Yes --> U
    D -- No --> E{"Local record already handed off to incoming owner?"}
    E -- Yes --> K
    E -- No --> F{"Which signed timestamp is earlier?"}
    F -- Incoming --> U
    F -- Local --> K
    F -- Equal --> G{"Which owner key sorts first?"}
    G -- Incoming --> U
    G -- Local --> K
~~~

Rules in plain language:

1. **Same owner:** the newer signed record wins.
2. **Ownership hand-off:** a valid hand-off signed by the current owner can transfer the name.
3. **Previously transferred record:** the former owner cannot override a record that proves it was handed off to the incoming owner.
4. **Conflicting claims:** without a valid hand-off, the earlier signed timestamp wins. If timestamps are equal, the lexicographically smaller owner key wins.

A record expires one year after its signed timestamp. Nodes calculate expiry locally rather than copying an expiry value supplied by a peer.

## 6. Name types and content limits

The node currently accepts four types. PROXY is not accepted by this node implementation.

| Type | Purpose | Validation in the current code |
|---|---|---|
| SITE | A single HTML page | Value is limited to 500,000 UTF-8 bytes |
| REDIRECT | An external destination | HTTPS only; local, internal and selected special-use hostnames are rejected |
| BUNDLE | A small website stored inside the name record | 1–20 files, requires index.html, supported extensions: HTML, CSS, JS, JSON, TXT and SVG |
| PACK | A website whose file contents are stored separately as blobs | 1–200 files, requires index.html, maximum declared total size 5 MB |

### PACK file support

The current MIME map includes these extensions:

html, css, js, mjs, json, txt, svg, xml, png, jpg, jpeg, webp, gif, ico, woff2, woff, ttf, mp3, mp4, webm, and pdf.

Current PACK limits:

- Maximum 200 files per manifest.
- Maximum 5,000,000 bytes total declared size.
- Maximum 1,400,000 bytes for an individual fetched blob.
- Every blob is verified against its SHA-256 address before it is saved.

### Name format

A name label must:

- Contain 3–30 characters.
- Use lowercase letters, digits, and hyphens only.
- Start with a lowercase letter or digit.
- Not be one of the reserved labels.

The current reserved list includes www, admin, api, register, nasej, root, gateway, mail, ftp, ns, dns, registry, about, help, and test.

## 7. Quick start

### Requirements

- Node.js 20 or newer.
- A writable data directory.
- Network access to the peers you want to use.

### Clone and run

~~~bash
git clone https://github.com/Ibrahim35pe/nasej-repo.git
cd nasej-repo

node nasej-node.mjs \
  --port 8787 \
  --data ./data \
  --peer https://nasej.pages.dev \
  --peer https://nasej-net-gw.pages.dev
~~~

The standalone CLI accepts local registration by default. To run a mirror that does not accept local registrations or blob uploads, add --read-only.

### Verify the node

~~~bash
curl http://localhost:8787/health
curl http://localhost:8787/api/node
curl http://localhost:8787/api/names
~~~

The homepage is available at http://localhost:8787/. A name can be opened at http://localhost:8787/n/<name>/ when a live record for that name exists on the node.

## 8. Android and Termux

A compatible Android phone can run the Node.js prototype through Termux. This is useful for experiments, local testing, and small nodes. It does not guarantee continuous uptime: Android may stop background processes because of battery management or system restrictions.

~~~bash
pkg update
pkg install nodejs-lts git

git clone https://github.com/Ibrahim35pe/nasej-repo.git
cd nasej-repo

node --version

node nasej-node.mjs \
  --port 8787 \
  --data ./data \
  --peer https://nasej.pages.dev \
  --peer https://nasej-net-gw.pages.dev
~~~

Keep the data directory on persistent storage. If Android or Termux stops the process, start it again when you need the node online.

## 9. Configuration

### Command-line options

| Option | Description | Default |
|---|---|---|
| --peer URL | Add a synchronization peer; may be repeated | No peers |
| --port NUMBER | HTTP listening port | PORT or 8787 |
| --data DIR | Directory for node data | NASEJ_DATA or ./data |
| --interval SECONDS | Time between synchronization attempts | 300 seconds; effective minimum is 60 |
| --public-url URL | Public URL reported in node information | NASEJ_PUBLIC_URL or empty |
| --read-only | Disable local registration and blob upload | Disabled in standalone CLI |
| --once | Synchronize once, then exit | Disabled |

### Environment variables

| Variable | Description |
|---|---|
| PORT | HTTP listening port |
| NASEJ_DATA | Local data directory |
| NASEJ_PEERS | Comma-separated peer URLs |
| NASEJ_PUBLIC_URL | Public URL advertised by the node |

Example:

~~~bash
PORT=8787 \
NASEJ_DATA=./data \
NASEJ_PEERS=https://nasej.pages.dev,https://nasej-net-gw.pages.dev \
node nasej-node.mjs
~~~

## 10. HTTP API reference

The following routes are implemented by the current node.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /health | Basic health response |
| GET | /api/node | Node ID, name count, peers, registration mode, last sync and public URL |
| GET | /api/peers | Configured peer list |
| GET | /api/names | Sorted list of live name labels |
| GET | /api/record/:name | Signed record for one name |
| GET | /api/resolve/:name | Resolution metadata for one name |
| GET | /api/export?after=<timestamp:label>&limit=20 | Paginated signed records for synchronization |
| GET | /api/blob/:sha256 | Retrieve a stored blob |
| PUT | /api/blob/:sha256 | Upload bytes only when their SHA-256 matches the requested hash |
| POST | /api/register | Submit a signed registration request |
| GET | /n/:name/ | Serve the content associated with a name |

The export cursor uses the form timestamp:label. Export pages are sorted by signed timestamp and label. The export endpoint accepts a page limit from 1 to 50; its default is 20.

### Example requests

~~~bash
# Health
curl https://YOUR-NODE.example/health

# Node information
curl https://YOUR-NODE.example/api/node

# Known names
curl https://YOUR-NODE.example/api/names

# Resolve a name
curl https://YOUR-NODE.example/api/resolve/kanz

# Get a record
curl https://YOUR-NODE.example/api/record/kanz
~~~

Replace YOUR-NODE.example with the real URL of your deployed node.

### API behavior notes

- Blob paths use a 64-character lowercase SHA-256 hex digest.
- Read-only nodes reject POST /api/register and PUT /api/blob/:sha256.
- Registration and blob-upload attempts have simple in-memory per-IP rate limits.

## 11. Peer synchronization

A node synchronizes with the peer URLs passed on the command line or through NASEJ_PEERS. Peer discovery is manual in this version.

### Synchronization flow

~~~mermaid
sequenceDiagram
    participant A as Local Node
    participant B as Configured Peer
    participant C as Blob Peer
    A->>B: GET /api/export?after=cursor
    B-->>A: Signed records and next cursor
    loop For each imported record
        A->>A: Validate record and signatures
        A->>A: Apply conflict-resolution rules
        A->>A: Save accepted record
    end
    A->>C: GET /api/blob/<sha256>
    C-->>A: Blob bytes
    A->>A: Recalculate SHA-256
    A->>A: Save only matching bytes
~~~

### Synchronization behavior

- Each peer has its own cursor in local state.
- The node imports records in pages and revalidates every record.
- Missing PACK blobs are requested from configured peers.
- Blob bytes are checked against their SHA-256 hash before saving.
- A failed peer is skipped so other peers can still be tried.
- Synchronization is eventual, not instantaneous.
- The current implementation has a finite page loop per synchronization pass.

### Existing gateways

The current code uses these gateway URLs as example peers:

- https://nasej.pages.dev
- https://nasej-net-gw.pages.dev

The original project notes state that these live gateways serve exports but do not yet pull records from independently running nodes. A name registered only on a node therefore should not be assumed to appear automatically on those gateways.

## 12. Data storage

The node stores its local state under the directory supplied through --data or NASEJ_DATA.

| Path | Contents |
|---|---|
| names.json | Accepted name records |
| state.json | Node identity, synchronization cursors and last-sync information |
| blobs/ | Files stored under their SHA-256 hashes |

Use persistent storage for a long-running node. If the data directory is deleted or a host provides only temporary storage, the node must rebuild its local view from peers that still have the records and blobs.

## 13. Deployment templates

The repository contains starter configuration for several deployment styles.

| Platform | Files in this repository | Configured behavior |
|---|---|---|
| Render | render.yaml, Procfile | Runs the Node.js process in read-only mode |
| Koyeb | package.json | npm start runs the node in read-only mode |
| Vercel | vercel.json, api/index.mjs | Routes requests to the serverless fetch handler |
| Netlify | netlify.toml, netlify/functions/node.mjs | Uses the serverless fetch handler |

### Important deployment notes

- The serverless adapter is read-only by default.
- The adapter uses /tmp/nasej-data; temporary serverless storage may be cleared between cold starts.
- The adapter re-synchronizes data from its configured peers after a cold start.
- Typical serverless execution environments do not provide the same persistent process and disk behavior as a continuously running node.
- The repository's HOSTING.txt explicitly says the included provider configurations have not been tested on the real hosting services.

Treat these files as deployment templates, not as proof that a successful production deployment has already been verified. Review the current restrictions of the hosting provider before relying on it for uptime or persistent data.

See [HOSTING.txt](HOSTING.txt) for the repository's short hosting notes.

## 14. Security model and known limitations

NASEJ is an experimental prototype and has not undergone a security audit. Do not rely on it as a critical production naming, identity, or hosting service.

### Current protections

- Ed25519 signatures for record ownership.
- SHA-256 validation for record values and content blobs.
- Validation of labels, record types, timestamps and metadata.
- Validation of optional ownership hand-off proofs.
- A content-security policy sandbox for served name content.
- Basic in-memory rate limits for registration and blob uploads.
- Read-only operation mode for mirror nodes and serverless adapters.

### Known limitations

1. **No automatic peer discovery.** Operators configure peer URLs manually.
2. **No native browser name root.** This repository alone cannot make every browser resolve .nasej names directly.
3. **No synchronized deletion.** A deleted name can return from a peer until its record expires.
4. **One-step transfer proof.** The current record stores a hand-off proof for one transfer, not a complete ownership history.
5. **Temporary disagreement is possible.** Nodes that remain disconnected can temporarily accept different claims; the deterministic rule applies when they synchronize.
6. **Registration controls are local.** Proof of work and the in-memory rate limits are not a complete distributed abuse-prevention mechanism.
7. **Gateway pull is not implemented.** The project notes say the existing gateways do not yet pull records from nodes.
8. **Serverless storage is temporary.** The fetch adapter uses /tmp and re-syncs after cold starts.
9. **Hosting templates are unverified.** HOSTING.txt says the real provider deployments have not been tested.
10. **No automated test file is present in the current repository tree.** The old README mentioned test-sync.mjs, but that file is not included in the current tracked file list.

These limitations are part of the project's current status and should not be confused with future roadmap items.

## 15. Repository structure

~~~text
nasej-repo/
├── nasej-node.mjs
├── api/
│   └── index.mjs
├── netlify/
│   └── functions/
│       └── node.mjs
├── package.json
├── Procfile
├── render.yaml
├── vercel.json
├── netlify.toml
├── HOSTING.txt
└── README.md
~~~

### Main files

| File | Role |
|---|---|
| nasej-node.mjs | Node implementation, validation, storage, synchronization, HTTP routes and serverless adapter |
| api/index.mjs | Vercel fetch-handler adapter |
| netlify/functions/node.mjs | Netlify fetch-handler adapter |
| package.json | Package metadata, Node engine and start script |
| render.yaml | Render service template |
| Procfile | Web process command |
| vercel.json | Vercel rewrite |
| netlify.toml | Netlify build and function configuration |
| HOSTING.txt | Hosting notes |

## 16. Developer reference

The main node module exports reusable functions and classes, including:

| Export | Responsibility |
|---|---|
| canon() | Canonical JSON serialization for signed messages |
| verify() | Ed25519 signature verification |
| signedMsg() | Canonical registration message |
| parsePack() | PACK manifest validation |
| checkRecord() | Incoming record validation and normalization |
| wins() | Deterministic record conflict resolution |
| Store | Local name records and blob storage |
| syncPeer() | Synchronize records from one peer |
| fetchMissingBlobs() | Fetch and verify missing PACK blobs |
| syncAll() | Synchronize with all configured peers |
| makeServer() | Create the HTTP server |
| makeFetchHandler() | Create a serverless fetch handler |

The runtime uses Node.js built-in modules. The current package does not require an npm install step for runtime dependencies.

### Contribution guidelines

- Describe the problem and expected behavior.
- Include exact reproduction steps for bugs.
- Add tests for security-sensitive changes.
- Keep protocol changes explicit and document compatibility implications.
- Label proposals and planned features as such; do not describe them as implemented before they exist.

## 17. العربية

**نسج NASEJ** مشروع مفتوح وتجريبي لاستكشاف شبكة أسماء مستقلة وموزعة. يعتمد النموذج الحالي على عقد يمكن تشغيلها بشكل مستقل، وسجلات أسماء موقّعة، وملفات يمكن التحقق منها باستخدام بصمات SHA-256، ومزامنة بين العقد من خلال عناوين peers يحددها المشغّل.

### الموجود حاليًا في المستودع

- عقدة Node.js تعمل بإصدار 20 أو أحدث.
- التحقق من ملكية سجلات الأسماء بتوقيعات Ed25519.
- التحقق من محتوى السجلات والملفات باستخدام SHA-256.
- دعم أنواع السجلات SITE وREDIRECT وBUNDLE وPACK.
- تخزين محلي للسجلات والملفات.
- واجهات HTTP لعرض الأسماء والسجلات والملفات والتسجيل.
- مزامنة بين العقد باستخدام عناوين نظراء محددة يدويًا.
- قوالب إعداد أولية لـ Render وKoyeb وVercel وNetlify.
- إمكانية تشغيل العقدة على Android باستخدام Termux.

### التشغيل السريع

~~~bash
git clone https://github.com/Ibrahim35pe/nasej-repo.git
cd nasej-repo

node nasej-node.mjs \
  --port 8787 \
  --data ./data \
  --peer https://nasej.pages.dev \
  --peer https://nasej-net-gw.pages.dev
~~~

لفحص العقدة افتح:

- http://localhost:8787/health
- http://localhost:8787/api/node
- http://localhost:8787/api/names

### ما الذي لم يكتمل بعد؟

هذا الإصدار لا يوفّر حتى الآن اكتشافًا تلقائيًا للعقد، أو مزامنة للحذف، أو جذرًا مستقلًا يجعل جميع المتصفحات تفتح أسماء .nasej مباشرة. كما أن بوابات المشروع الحالية لا تسحب بعد بيانات الأسماء المسجلة على العقد المستقلة، والكود لم يخضع لمراجعة أمنية. ملفات الاستضافة الموجودة قوالب أولية، وملف HOSTING.txt يذكر أنها لم تُختبر على خدمات الاستضافة الفعلية.

الهدف هو تطوير شبكة مفتوحة يمكن تشغيل عقدها ومراجعة بروتوكولها والمشاركة في تحسينها، مع توثيق واضح للفصل بين ما يعمل في النسخة الحالية وما يزال قيد التطوير.

---

<div align="center">

**NASEJ — Independent names. Verifiable content. Distributed nodes.**

[View the repository](https://github.com/Ibrahim35pe/nasej-repo) · [Report an issue](https://github.com/Ibrahim35pe/nasej-repo/issues)

</div>
