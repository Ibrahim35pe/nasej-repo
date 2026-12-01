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

## Serverless hosts (fetch handler)

Hosts that run a function instead of a long-lived server can use the same file:

    import { makeFetchHandler } from "https://nasej-net-gw.pages.dev/node/nasej-node.mjs";
    export default makeFetchHandler({ peers: ["https://nasej.pages.dev", "https://nasej-net-gw.pages.dev"] });

This mode is read-only, keeps data in /tmp and re-syncs from its peers after a cold start.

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
