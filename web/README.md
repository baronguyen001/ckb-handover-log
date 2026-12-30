# Handover Log

An English-only camera pickup and return app for the v1 protocol in `../docs/PROTOCOL.md`. The approved A layout supplies the rental inbox, record panel, timeline and next action bar. The B layout supplies position-by-position photos, signed scratch marks and pickup/return comparison. At phone widths the list opens each rental as a full-screen record with a back button. Fonts and assets are local; light and dark themes follow the device.

## Run and check

Use the installed Node (native TypeScript stripping) and pnpm. No new packages are required.

- `pnpm run typecheck`
- `pnpm run test`
- `pnpm run build`
- `pnpm run dev` serves the testnet build at `http://127.0.0.1:5178`.
- `pnpm run demo -- <system-scripts.json>` serves the isolated local demo at `http://127.0.0.1:5179`.
- `node scripts/devnet-e2e.mjs <system-scripts.json>` covers both signing flows, photos with positions and marks, removal, and contract errors 17, 19 and 21.

Run these checks sequentially on a small machine. The scripts do not start devnet: start it separately on `127.0.0.1:28114` when authorized. The local demo funds two fresh wallets and publishes the contract locally; keys exist only in memory. Its **Load sample data** button creates two clearly labelled local drafts with SVG artwork encoded as JPEG. It never sends these drafts. Reloading creates fresh demo wallets; existing drafts remain local to that browser origin. The production entry cannot import the demo or sample loader; build tests inspect bundled JavaScript and source maps for both.

No testnet handover deployment is configured in this repository. A maintainer must publish the compiled code using `deploy.html`, put its public deployment configuration in `src/deployment.testnet.json`, and rebuild. Until then, local drafting, saving, backup/restore and local file inspection work; signing and chain verification explain that configuration is missing. Never deploy to production as part of a UI change.

## Shop workflow

1. Start **New pickup** without a wallet. Shop-only notes contain the renter name, return date and private note. They are separate from the condition document and never appear in the renter review.
2. Enter the camera, serial number and renter's pasted testnet address. JoyID CKB and standard CKB addresses are accepted; other renter lock types are refused. Check the camera and accessories. Select a photo position, take or select a photo, and use **Mark scratches** to place up to ten marks. Each mark can have a 200-character note. Positions are front, back, screen, lens, accessories and other; only other can repeat, with at most six photos overall.
3. **Prepare file** connects a wallet only when needed and builds a complete draft. Download it and give it to the renter through an agreed method. Keep the original shop browser or back it up now.
4. In **Files**, load the renter-signed copy. The original locally prepared draft is required. The unchanged `record.ts` and `exchange.ts` checks protect the document, transaction body, party witnesses, renter refund and supported consent locks. The shop then signs and sends.
5. **Load records from chain** refreshes the authoritative state and finds records even when files are missing here. A pasted shop address allows read-only loading without a wallet. Saved states are never authoritative. On reopening/restoring, chain status is unknown until refreshed. Pending submissions block further actions; their hashes are saved before broadcasting so a reload does not enable a duplicate spend. A network outage during submission keeps spending actions locked until the node resolves the outcome.
6. **Receive camera** keeps the pickup checklist labels and photo positions. Checklist ticks and old item notes are cleared, so the shop checks every item again. New pickup checklists also start unchecked. Preparing either file asks for an in-page acknowledgement if an unchecked item has no note; these items are recorded as **Issue**. Return photos start empty, every pickup position needs a new photo, and reusing pickup photo bytes is refused. While editing a return, **Prepare file** is the main action and **Cancel return** restores the pickup view. Compare photos with the slider or **View side by side**; photos stay within 55vh and **What changed** lists checklist differences and newly recorded marks. An unchanged condition says **No differences recorded**.
7. **Close without renter** prepares a shop-only closing note. One in-page confirmation is required before signing. The record explicitly says **Closed by the shop, renter did not sign**. Closed records have a separate, single in-page confirmation to **Remove record and recover CKB**. Removal retains the local files and transaction history.

Due and overdue confirmed open rentals appear under **Due today** (overdue entries are labelled). Local drafts without an exchange file appear under **Drafts**; preparing a file moves them to **Waiting for renter**. Other groups are **Out on rent** and **Done**. Unchecked chain references stay under Waiting for renter with a status explanation. Completed condition documents are read-only and have no Save draft action; private shop notes still autosave. Successful pickup, return, closing and removal each keep a specific completion message after the list refresh. Search covers renter, camera, serial and local rental ID. Technical details contain addresses, hashes, deployment configuration and historical transaction lookup, including removal transactions.

The header wallet button opens a floating panel below the header. A connected wallet is shown using its first eight and last six address characters. Automatic demo connections leave the panel closed. On desktop the shop workspace fills the viewport; only the rental and record columns scroll.

## Renter and file checking

Choose **I am renting**, load the shop's file, enlarge photos and read the checklist, scratch notes and shared condition notes. The confirmation differs at pickup and return. Tick the reviewed checkbox, choose a wallet, and sign once. Download the signed file, send it back to the shop and retain a copy. A signed file cannot be signed again. The renter's plain input is refunded in full and the shop covers the network fee. JoyID Passkey CKB is listed first; other wallets are folded away. Popup and `blur` errors explain how to disable popup-blocking extensions for this site.

**Check a file** is independent of the shop/renter workflow and does not require a wallet. It recomputes photo digests, checks the displayed document against the transaction, and queries the node for commitment: **Matches the record on chain**, **Edited: ...**, or **Not on chain yet**. Results have distinct backgrounds and SVG icons, with the file contents below. Changes are described in ordinary words, such as **Front photo, mark 1: note changed**. A read-only preview may show structurally valid JPEGs whose digests changed; it never makes them acceptable for signing or storage. An unavailable node is reported as an unavailable check, not a match. A digest mismatch cannot recover the original content: keep original exchange files.

## Browser storage and recovery

`src/store.ts` uses IndexedDB database `handover-log-v1`. It saves rentals, shop-only notes, current condition drafts, exchange files and JPEG attachments, original prepared signing drafts, record references and transaction hashes. No wallet key or signing secret is stored. Autosave runs after edits; **Save draft** waits for a completed write. Reloading needs the same origin and browser profile. Clearing site storage loses these local files.

**Back up** downloads one JSON file containing all validated rentals, including private notes and photos. Keep it safely. **Restore** accepts up to 128 MB, validates every item and attachment before writing anything, and displays a review. Identical copies are skipped. For changed copies, choose **skip conflicts** or **keep both copies** with fresh local IDs. Existing rentals and original signing drafts are never silently replaced. The actual restore is one IndexedDB transaction. Backups do not establish chain status; refresh from the node after recovery.

Limits: exchange files are at most 24 MB; a JPEG attachment is at most 3 MB in base64. Image imports accept JPEG/PNG/WebP up to 15 MB, resize to at most 1600 px, and encode JPEG. Document keys and mark types are checked strictly. Names, checklist entries, photos, marks and shared notes are hashed and signed; shop-only notes are not. No photos or names are uploaded to the chain. Text from files and node responses uses DOM text APIs. Photo hashes establish unchanged bytes, not who caused damage or whether a photo is truthful.

Tests run one file at a time to limit memory use. They cover the original signing safeguards, strict positions/marks, backup validation and conflict handling, storage reopening (with an asynchronous IndexedDB test double), grouping and dates, edited file checks, English-only UI source and production demo isolation.

The initial UI passed 35 checks in one disposable headless browser: real IndexedDB reload, photos and marks, damaged backups, both conflict choices, renter privacy and review gating, file-edit detection, and 375/1440 px layouts in both themes. Those checks predate the follow-up refinements above. The main session subsequently completed the full devnet workflow in a browser. This follow-up deliberately launches no browser and leaves visual rechecking to that session. Its added unit tests cover fresh checklists, issue acknowledgement before wallet access, Drafts grouping, readable change descriptions, edited-photo previews, What changed, return action state and completion messages.
