# ckb-handover-log

A condition record for rented equipment on Nervos CKB. A camera rental shop and its customer both sign the same photos and checklist when the camera goes out, and again when it comes back. Neither side can change the record later.

**Status:** prototype. The contract is on CKB testnet. The author has run pickup and return there, playing both sides with two JoyID wallets: [pickup](https://testnet.explorer.nervos.org/transaction/0x9c6918cb6f644cfc60f096f6b8d65e8dad83526969c4e4b733380cb9d1e7fdaf), [return](https://testnet.explorer.nervos.org/transaction/0x8e2fe54a926a0500b5958aaeb09d44a7a14eb5848c8b9cc82bf2265b19e85f16). No shop uses it yet.

Page: https://baronguyen001.github.io/ckb-handover-log/

Contract code cell: [`0x6657609c…4f0c22`, output 0](https://testnet.explorer.nervos.org/transaction/0x6657609c1a5632ad2eee208ce5600ae14f4e8c01a00ee147d9ebb433a44f0c22), code hash `0x56ceb0d0990749b42d3fc2b2c6a9887728d3d57b2e4dea1013ccd50f0c87f45a` (`data1`).

## The problem

Rental shops and customers argue about scratches and missing parts at return time. The proof is usually photos in a chat or a paper form, and each side has its own copy. When the copies differ, nobody can tell which one is the original.

A shared database does not settle this, because the shop runs it. Here the hash of the agreed document sits in a CKB cell, and a contract only accepts changes that the right people signed. Either side can check a file against the chain without asking the other.

If a signed PDF is enough for both sides, use that. This is for the case where they also need to agree on which version is the latest one.

## How it works

![Comparing pickup and return photos](docs/images/compare.png)

1. **Hand over.** The shop fills in the checklist, takes a photo of each side and marks existing scratches. The renter reviews and signs, then the shop signs and sends.
2. **Return.** Same steps, with new photos. The record moves from `OUT` to `RETURNED`.
3. **Close alone.** If the renter disappears, the shop can close the record without them. It is then marked `CLOSED_BY_SHOP`, so nobody can mistake it for an agreed return.
4. **Remove.** A finished record can be removed to free the CKB locked in it. The history stays in past transactions.

Each side signs with a wallet twice: once at pickup and once at return. Drafts, photos and reviews need no wallet.

Photos and checklists never go on chain. The two parties keep the files. Anyone can load a file into "Check a file" to see whether it matches the chain, or which photo, mark or line was edited.

![A file with an edited scratch note](docs/images/check-a-file.png)

Rules, data layout and error codes: [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Run it

Developed on Node.js 26 with pnpm. The contract tests also need `ckb-debugger`.

Contract, from `contract/`:

    pnpm install --frozen-lockfile
    pnpm run build
    pnpm exec jest

Web, from `web/`:

    pnpm install --frozen-lockfile
    pnpm run test

Local demo with two temporary wallets. Start `offckb node` in another terminal first, and save the output of `offckb system-scripts` as a JSON file:

    pnpm run demo -- <system-scripts.json>

Then open http://127.0.0.1:5179 and switch between Shop and Renter.

Full round trip against the devnet, including three cheating attempts that the node must reject:

    node scripts/devnet-e2e.mjs <system-scripts.json>

## Limits

- A photo hash shows that a file did not change. It does not show who caused the damage.
- The contract does not hold a deposit or any payment.
- The renter needs a JoyID or standard CKB address with one plain cell. The page gives the full amount back in the same transaction.
- The two parties pass a file to each other to sign. There is no server that does it for them.
- The shop's rental list lives in its browser. Use Back up, because clearing the browser data deletes it.
- Not audited. Do not use it with real money.
- The contract is about 29 KB, so publishing it locks about 29,000 CKB until that cell is spent.

## AI use

Most of this code, its tests and this README were written with AI tools, directed by the author.

## License

MIT, see [LICENSE](LICENSE).
