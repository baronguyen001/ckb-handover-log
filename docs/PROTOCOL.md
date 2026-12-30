# Handover record protocol (v1)

One record is one CKB cell. It says that a shop and a renter agreed on the condition of an item when it was handed over, and again when it came back.

## Cell

- **Lock:** the shop's own wallet lock.
- **Type script:** this contract, run by ckb-js-vm.
- **Type args, 131 bytes:** `0x0000` (2) + contract code hash (32) + hash type (1) + record id (32) + shop lock hash (32) + renter lock hash (32).
- **Record id:** Type ID style, `hashTypeId(first input, output index of the record)`.
- **Data, 66 bytes:** version (1, always `1`) + state (1) + handover hash (32) + closing hash (32).

| State | Name | Closing hash |
| --- | --- | --- |
| 1 | OUT | all zeros |
| 2 | RETURNED | hash of the return document |
| 3 | CLOSED_BY_SHOP | hash of the shop's closing note |

## Rules

A party "takes part" in a transaction when at least one input cell has that party's lock hash. The lock of that input checks the signature.

| Action | Record cells in, out | Who takes part | Rule |
| --- | --- | --- | --- |
| Hand over | 0, 1 | shop and renter | state OUT, handover hash not zero, closing hash zero, id valid |
| Return | 1, 1 | shop and renter | OUT to RETURNED, closing hash not zero |
| Close alone | 1, 1 | shop | OUT to CLOSED_BY_SHOP, closing hash not zero |
| Remove | 1, 0 | shop | only from RETURNED or CLOSED_BY_SHOP, frees the CKB |

Always: shop and renter lock hashes differ, the output record is locked by the shop lock, version and handover hash never change. Nothing else is allowed.

## Error codes

| Code | Meaning |
| --- | --- |
| 10 | type args are not 131 bytes, or shop and renter are the same |
| 11 | wrong number of record cells |
| 12 | data is not 66 bytes, or version or state is unknown |
| 13 | a new record is not a clean OUT record |
| 14 | the id does not match the first input |
| 15 | this state change is not allowed |
| 16 | the shop does not take part |
| 17 | the renter does not take part |
| 18 | the record output is not locked by the shop |
| 19 | the handover hash changed |
| 20 | the closing hash is zero |
| 21 | an open record cannot be removed |

## Off-chain document

Photos, names and checklists stay with the two parties. The chain only holds a hash.

- Document: canonical JSON (object keys sorted, no whitespace, UTF-8) with `v`, `kind` (`handover`, `return` or `close`), `salt` (32 random bytes, hex), `item` (name, serial), `checklist` (label, ok, note), `photos` (name, slot, sha256, marks), `note`, `createdAt`. A `return` or `close` document also has `handoverHash`.
- `slot` is `front`, `back`, `screen`, `lens`, `accessories` or `other`. `marks` is a list of existing scratches: `x` and `y` from 0 to 1000 (position in the photo, integers) and `note`. Marks are signed with the rest of the document.
- The renter's name, the due date and the list of rentals are the shop's own notes. They are not in the document, and the page must not show them to the renter as if they were signed.
- Hash on chain: `hashCkb` (blake2b-256 with the CKB personalization) of those bytes.
- The salt stops someone from guessing a short document from its hash.

## Signing by two wallets

1. The shop builds the full transaction: record cell, one plain cell of the renter as input, and an output that gives the renter the same amount back. The shop pays the fee and the record's CKB.
2. The shop's wallet prepares its witness and cell deps, then the page exports a file with the draft, the document and the photos.
3. The renter opens the file. The page recomputes every hash, checks that the renter gets the full amount back, shows the photos and checklist, then the renter signs and exports the file again.
4. The shop opens it. The page checks that inputs, outputs and data are exactly the ones drafted, then the shop signs and sends.

## Limits

- A photo hash shows that a file did not change. It does not show who caused damage, or that the photo is honest.
- A renter whose wallet lock can be spent without a signature (for example anyone-can-pay) gives no real consent. The page must refuse such locks.
- If the renter disappears, the shop can only close alone, and the record says so.
