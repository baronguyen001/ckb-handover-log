# Handover web

A framework-free CCC 1.3.10 app for the v1 protocol in `../docs/PROTOCOL.md`.
Use Node with native TypeScript stripping and the existing pnpm installation.

- `pnpm run typecheck`
- `pnpm run test`
- `pnpm run build`
- `pnpm run dev` serves the testnet build at http://127.0.0.1:5178.
- `pnpm run demo -- <system-scripts.json>` serves the isolated local demo at http://127.0.0.1:5179.
- `node scripts/devnet-e2e.mjs <system-scripts.json>` exercises both workflows and contract errors 17, 19, 21.

Start devnet separately at 127.0.0.1:28114. These scripts never start it.
The demo waits for `../contract/dist/handover.bc`, uses only local RPC, funds fresh wallets with the installed offckb faucet, and publishes the contract locally. Random keys remain in memory and disappear when the page/process closes. Refreshing the demo creates new wallets. Demo modules are separate from the production entry points; a build test checks isolation.

For testnet, publish compiled handover.bc with deploy.html, put the resulting public configuration in src/deployment.testnet.json, then rebuild. No testnet deployment is bundled yet.

Shop: connect a wallet, enter the renter's JoyID or standard CKB secp256k1 address, fill the editable condition document and choose up to six photos. Preparing a handover/return creates a complete unsigned draft. Export it to the renter. Keep this browser's local storage: it stores the original transaction fingerprint used to check the returned file.

Renter: select Renter, connect the matching wallet, import the JSON, review the document and photos, sign, then export the signed file. The renter needs one plain cell. Its capacity is returned in full; the shop pays capacity and fees. Anyone-can-pay and unknown renter locks are refused.

Shop: import the renter-signed file in the browser that saved the draft, then sign and send. Both lock dependencies and the renter witness are prepared before fee calculation and the first signature. The shop wallet prepares its own dependencies during fee completion. Later preparation must leave the raw transaction hash unchanged; signing cannot change the other party's witnesses.

Select an OUT record before preparing a return or unilateral close. Closed records can be removed to recover capacity. CLOSED_BY_SHOP explicitly means the renter has not signed the closing document. A unilateral close is prepared for review, then sent with the separate close-and-send button.

The viewer uses live records at the shop address or a committed transaction hash, including historical cells. Times come from block headers. Load the handover and return/close files to compare photos side by side. Photo digest failures name the changed attachment; document comparison names changed JSON paths. A chain digest mismatch establishes that the file differs, but cannot recover missing original fields: retain the original exchange files with both parties.

JSON imports are bounded to 24 MB; each JPEG attachment is bounded to 3 MB in base64. Image imports accept JPEG/PNG/WebP up to 15 MB, resize to at most 1600 px and encode JPEG. UI text from files uses textContent. No photos, names or checklists are uploaded to chain or persisted automatically.

The renter can use a JoyID main key or a standard CKB secp256k1 lock. A JoyID sub key is refused with a message. Other CCC wallet address types may connect but cannot provide renter consent until their lock semantics and witness sizing are implemented explicitly.
