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
Honest limits: market listings and offers live on the node where they were made (they are not synced). REDIRECT names on a node show a redirect page, they are not proxied. PROXY names are not supported on nodes. Names registered while the sequencer (nasej.pages.dev) is unreachable are provisional until it is back. The page texts mention "this gateway", that wording comes from the gateway site.
