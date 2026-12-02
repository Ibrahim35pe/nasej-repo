# NASEJ node (prototype v0.1)

A node stores signed name records and content-addressed files, serves them over HTTP, and syncs with other nodes
and gateways. No database, no npm packages. One file: `nasej-node.mjs`. Needs Node 20 or newer.

Not security reviewed. Prototype.

## Run

    node nasej-node.mjs --port 8787 --data ./data --peer https://nasej.pages.dev --peer https://nasej-net-gw.pages.dev

Options: `--peer URL` (repeat), `--port`, `--data DIR`, `--interval SECONDS` (default 300), `--public-url URL`,
`--read-only` (no local registration), `--once` (sync one time and exit).
Env: `PORT`, `NASEJ_DATA`, `NASEJ_PEERS` (comma list), `NASEJ_PUBLIC_URL`.

Any host that runs Node works: a VPS, a free container host, a home PC, a phone with Termux.
Keep the `data` folder on persistent storage, otherwise the node re-syncs from its peers after a restart.

## Registering on a node (new)

A node that is not started with `--read-only` has its own page at `/register`. The name is signed in the browser (the key never leaves it)
and posted to the node. The node then pushes the signed record (and the files of a PACK) to all its peers at once and tells the user
"copied to N of M". Peers that were down stay in an outbox and are retried on the next sync. Other nodes pick the name up by syncing,
and the two gateways pull it from nodes (on a miss, and on /api/pull).

Why the push matters: free hosts wipe their disk when they restart. A name that exists on only one free node can be lost.
Rule of thumb: register only when the page says it was copied to at least one other place, and keep a backup of your key.

Peers: nodes list peers at `/api/peers` and learn each other from there (https public hosts that answer as a NASEJ node, max 30).
Records carry their proof-of-work nonce, so every receiver re-checks signature and proof of work. Records from before nonces existed
are accepted on signature alone.

Not done yet: deletes do not sync, a transfer proves only one step, and a gateway and a node can still disagree on who was first
(the gateway keeps first-come, nodes keep earliest signed time).

## Serverless hosts (fetch handler)

Hosts that run a function instead of a long-lived server can use the same file:

    import { makeFetchHandler } from "https://nasej-net-gw.pages.dev/node/nasej-node.mjs";
    export default makeFetchHandler({ peers: ["https://nasej.pages.dev", "https://nasej-net-gw.pages.dev"] });

This mode keeps data in /tmp, re-syncs from its peers after a cold start, and pushes registrations to peers before it answers.

## What it serves

- `GET /n/<name>/...`   open a name (sandboxed, same CSP as the gateways)
- `GET /api/names`, `/api/resolve/<name>`, `/api/record/<name>`
- `GET /api/export?after=<ts:label>&limit=20`   signed records, paged. This is the sync protocol.
- `GET|PUT /api/blob/<sha256>`   files by hash; the bytes must hash to the address
- `POST /api/register`   register a name straight on this node (same signing + proof of work as the gateways)
- `GET /api/node`   node info

## Sync rules

1. A node never trusts a peer. It re-checks every record: label rules, hash of the value, Ed25519 signature of the owner,
   metadata signature, type limits. Expiry is derived from the signed time (one year), never copied.
2. Same owner: the newer signed record wins.
3. Different owners for one name: a valid signed hand-off (transfer) from the current owner wins. Otherwise the
   earlier signed time wins; a tie goes to the smaller key. Every node reaches the same answer.
4. Files are fetched by sha256 from any peer that has them and verified before saving. A dead peer is skipped.

## Known limits (honest list)

- Deletes are not synced. A deleted name can come back from a peer until it expires.
- Transfers carry a one-step proof only (previous owner to new owner), not a full history.
- Proof of work and per-owner name limits are checked only where a name is registered. Importing from a peer trusts
  that you chose peers you accept spam from.
- Two nodes that never meet can accept different owners for one name; the rule above settles it when they sync.
- Peers are listed by hand. There is no automatic peer discovery.
- The live gateways (nasej.pages.dev, nasej-net-gw.pages.dev) serve the export but do not pull from nodes yet.
  Names registered only on a node reach the gateways when we add that pull. They are not live there today.
- A browser cannot type `kanz.nasej` without an add-on, an app, or a DNS root. Open names by node or gateway links.

## Test

    node test-sync.mjs

Starts two nodes on localhost. Node A pulls the live registry, node B pulls only from A. Checks forged and tampered
records, file copy by hash, conflicts, hand-off and a dead peer.


## Deleting a name and transfer history
Deleting a name: the owner signs a delete (the /register page has a button). It is pushed to peers at once and also travels in /api/export as "tombs", so every node and gateway that syncs drops the name, and an older copy of it can not come back. Only the owner key can delete.
Transfers: a record that was handed over carries the full chain of earlier hand-offs (tproof.chain, up to 20 links), each signed by the previous owner. A broken chain is dropped, the last hop still counts. If the new owner later changes the content, the chain resets.

## One rule for double registrations: a shared ordered ledger
The nasej gateway (nasej.pages.dev) is the sequencer. It writes every ownership change (claim, transfer, release) into a hash-chained ledger, in the order it saw them, at /api/ledger. The second gateway and every node copy the ledger, check the chain from the start, and the ledger owner wins no matter what time the signer wrote, so back-dated claims do nothing and cut-off nodes converge when they reconnect. A node that sees the sequencer rewrite history (shorter ledger, changed hash, broken link) stops following it. Set NASEJ_LEDGER to another sequencer URL, or "none" to run without one.
Honest limits: this is one ordering server, not a decentralized chain like Handshake or Namecoin. If it lies in a way that keeps the chain valid (for example it gives a name to someone else before anyone mirrored it), nodes cannot tell. Names not yet in the ledger (not yet seen by the sequencer) use the old provisional rule: earliest signed time, only in the first hour.

## The node is a full website
Open a node's address in a browser and you get the whole site: home, discover, register (with files), my names, market, transfer, developers, gateways. It works with no gateway. Registration, delete, transfer, listings and offers are all handled by the node itself and pushed to peers. /register-lite is a small fallback page, /node lists the names.
Honest limits: market listings are signed notices that sync between all nodes and the two gateways (see "Market sync"). Buy offers are copied to all hosts when sent, with a retry queue on nodes; reading or clearing offers stays on the host you used. REDIRECT names on a node show a redirect page, they are not proxied. PROXY names are not supported on nodes. Names registered while the sequencer (nasej.pages.dev) is unreachable are provisional until it is back. The page texts mention "this gateway", that wording comes from the gateway site.

## Run it as a gateway (any host, no Cloudflare needed)

Every node is already a full website + registration + resolver. These flags make it a portable gateway:

    node nasej-node.mjs --port 8787 --data ./data --public-url https://my-gateway.example.com --storage sqlite

- `--storage sqlite` keeps everything in one file (`data/nasej.sqlite`) using Node's built-in `node:sqlite` (Node 22.5+; Node 22.5 to 22.12 may need `--experimental-sqlite`). No npm packages. If it is not available the node says so and uses plain files. `--storage file` is the default. An existing file-based data folder is imported once when you switch.
- `--public-url` lets the node announce itself to its peers so other gateways find it. Peers are found through each other, saved in the data folder, and checked: a peer is only kept if it has the same first ledger entry (same network). A wiped disk starts again from the seed list (`--peer`, `--peers-file`, or the built-in seeds) and re-copies names and the ledger from any peer.
- `--sequencer` makes this node the one that puts ownership changes in order (claim, transfer, release) in the hash-chained ledger. A network has ONE sequencer at a time. Every other node/gateway follows its head and can copy the ledger entries from any peer.
- Honest limits: ordering depends on one sequencer; moving to another sequencer needs a deliberate, announced switch (not automatic yet). Not security reviewed. Market: listings sync between nodes and gateways; offers are copied with retries, read/clear is per host. PROXY names are not supported on nodes.

### Upload and forget
Put the folder (or just `nasej-node.mjs`) on a host and start it with `node nasej-node.mjs`. With no flags it: reads the host's address from the host's own settings (Render, Vercel, Fly.io, Railway, Koyeb, Heroku, Netlify, Replit, Glitch, Codespaces, or `PUBLIC_URL`); on any other host it learns the address from the first visit, after checking that the address really reaches this node; uses SQLite if the Node version has it; starts from the built-in seed peers; copies names and the ledger; and announces itself so other gateways add it. Hosts that sleep, delete the disk or only run per request (serverless) still work: the node re-copies everything from its peers when it wakes.
Not automatic everywhere: a host must give you a public https address and let the program stay running (serverless hosts only run it while a request is open, so announcing happens on traffic); nodes behind a home router or phone with no public address can sync but cannot be reached or announced; the two Cloudflare gateways accept announcements (POST /api/announce), so a new node with a public https address is listed on every host.

## Market sync and full copies (added)
- New listings and delistings are signed notices. A node pushes them to all known nodes at once and also pulls them on every sync (`GET /api/market/export`, `POST /api/market/ingest`). A listing only counts while the name is live and owned by the signer.
- Buy requests are copied to all hosts when they are sent (nodes and gateways, each with its own offer id so a repeat does nothing). A node keeps a retry queue for hosts that did not answer (up to 12 tries or 3 days). A gateway tries each node twice, no queue. Reading or clearing a request stays on the host you used; an offer cleared on a host is remembered by id there so a late repeat does not bring it back.
- A registration received from another node is passed on to the rest at once.
- Every node pulls and keeps the bytes of every registered site file, so files are served from any node if another host is down.
- The two Cloudflare gateways take part in market sync (the same signed notices: `GET /api/market/export`, `POST /api/market/ingest`; proof of work and the owner signature are re-checked, and a listing only counts while the name is live and owned by the signer there). Limits: read/clear of offers is not merged between hosts; a gateway does not queue failed offer pushes; the daily request caps of the free gateways apply. Not security reviewed.

## Instant pull (poke)
- `POST /api/poke` on a node starts that node's own normal sync at once (at most one per 5 seconds). It accepts no data from the caller.
- The two Cloudflare gateways poke every announced node after a successful register, delete, transfer or listing. Nodes running older code ignore it and catch up on the periodic sync.

## Confirm before risky actions (fingerprint / screen lock)
- Delete, sell, remove a listing and transfer ask the device to confirm first. Where the browser has a fingerprint or screen lock (WebAuthn, user verification required) it asks for that. First use sets it up once. Where there is none, the user types the name to confirm.
- What this protects: someone pressing buttons in the owner's open browser. What it does not protect: it is a check inside the page, it does not encrypt the key. Someone who can open the developer tools or copy the browser storage, or who holds the key backup file, is not stopped. Not security reviewed, not tested on real fingerprint hardware (tested with stand-in browser objects).

## Which hosts hold a name
- `GET /api/holders/<name>` (nodes and gateways) asks the gateways, the announced nodes and the default seeds whether they hold the name and whether their copy has the same owner and content. The name details page (`/name/<name>`) shows the result. A host that does not answer shows as "no reply". This is a live check of the hosts this node knows about, not a proof that no other host has it.

## Link names open at once
- A name of type REDIRECT sends the visitor to the target immediately (HTTP 302). Only https targets are allowed, so a javascript:, data: or http link is refused (502). The small page that comes with the redirect shows the notice and a plain link, runs no script, and is only a fallback.
- The details page lists, for every host that holds the name, a direct link to `/n/<name>/` on that host with open and copy buttons, and a button that copies all links.
