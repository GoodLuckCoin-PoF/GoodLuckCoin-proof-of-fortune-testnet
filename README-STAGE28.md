# GLC Stage 2.8 — PoF v1 (Testnet preview)
This package is based on Stage 2.7 Complete. It creates a separate preview, Vault, operator key, journals, archive and maintenance paths. It does NOT migrate balances or disable any existing service. Do not use real TON, mainnet keys or mainnet jettons.

## Deployment on the existing VPS
1. Extract under /root, run `bash /root/stage28-release/deploy/prepare-preview.sh --prepare`.
2. Open https://stage2.45-139-78-68.sslip.io/stage28-preview. The output contains the exact newly derived Vault. Connect admin TESTNET wallet. Deploy, bind its jetton wallet, fund 10000 test GLC. Check address in UI matches output.
3. Run `bash /root/stage28-release/deploy/prepare-preview.sh --start-test` then `--status`.
4. Test first solo and then two participants (both confirm VRF, one signs). Test with a missing VRF, signing timeout, refunds and archives. Verify actual inbound refunds in wallet(s), not only operator confirmation.
5. Claim 10 GLC via the Vault, verify actual jetton credit and journal clearing. Verify daily quota, old Vault claim route and archive retrieval. Do not promote before all live checks. Mainnet deployment and automatic migration are deliberately not included.

## Checklist — implemented and limits
### 1. PoF block format and data
1. Header magic 0x504F46 and schema version 1; Testnet network.
2. New zero-based round number (accepted launch increments on grant ACK); slot ID remains epoch-based for 20-minute protocol.
3. Group index and previous block hash; ordered publication.
4. Header seed = round shuffle checkpoint TON masterchain root, seqno included.
5. Each participant retains its own canonical VRF input derived from wallet, slot ID, committed public key and MC root, plus seed block seqno and root hash. The shared shuffle checkpoint and participant VRF checkpoints are distinct; not a single common VRF input.
6. Actual publication and signing timestamps from TVM, participant count.
7. Actual GLC stake-at-admission and fees in nanoGLC; no fake burn. Reward 10 GLC per signed block.
8. Canonical body hash is the TON cell representation hash of the dictionary commitment, not JSON text hash.
9. Producer signature is a detached Ed25519 signature over a domain-separated manifest using the registered VRF key; wallet sender also checked. Signature covers round base and manifest, not the future prior-group block hash or finalization timestamp. Sequential publication commits actual parent, manifest and signature/times. This preserves simultaneous signing across groups. Exact customer header-signature format requires agreement or switching to sequential signing.
10. Body records sorted by VRF output (tie by raw wallet); full 64-byte beta, 80-byte ECVRF pi, 32-byte pubkey, seed, LuckLevel, stake and fees. Published groups contain only accepted VRF members; missed VRFs remain in separate round state/settlement.
11. Admission query and exact registry transaction LT committed on-chain. There is no new 10 GLC transfer per round: existing Vault stake is used. Actual stake may exceed 190 GLC per group; do not describe it as a new transfer. Registration transaction hash can be looked up with the read-only command below; it is not committed in the archive because TVM cannot know its own final transaction hash at admission.

### 2. Independent proof and election
12. Five Merkle roots committed on-chain, domain-separated TON cell hashes, sorted raw wallet, duplicate odd node.
13. Participants root includes accepted wallets; separate outputs root.
14. Proofs root; seed root; public-key root.
15. Proof verification ECVRF with registered public keys and per-participant seed.
16. Luck snapshot on admission, exact integer weight 1000 + LuckMilli (LuckLevel 0..3).
17. Reproduce partition, weighted rejection-sampling candidate order without replacement. Winner is first scheduled eligible candidate who signs on time, not simply maximum or minimum beta.
18. Fixed 120s windows, missing candidates advance, missed/unconfirmed VRF excluded.
19. Verify signature, all roots, body hash, publication hash, canonical candidate and signing timestamp. Trusted expected hash must be obtained independently from the canonical registry on-chain. Offline verifier proves consistency with that anchor; it does not independently prove TON consensus or masterchain block finality.
20. Download complete PoF JSON, roots and member packet; view Luck, seed, signature, candidate order, hashes, economics.

### 3. Withdrawals
21. Minimum test withdrawal 10 GLC enforced on-chain (not just frontend).
22. Max cumulative 5000 GLC rewards per wallet per UTC calendar day.
23. Reservation on request; pending lock protects against concurrent withdrawal and replay.
24. Failed directly bounced transfer releases same-day quota; admin return reconciliation remains restricted and evidence-based.
25. Only Vault requests token transfer from its own Jetton wallet; reward ledger debited before send; no direct participant request to reserve wallet.
26. Existing exact receipt maintenance, operator success-only attestation, no timeout re-payment.
27. Luck halves upon confirmed cumulative daily withdrawal reaching 5000 GLC, not for each 10 GLC test withdrawal (prevents splitting to avoid threshold).
28. Display remaining UTC quota in Rewards UI. Stake return separate from rewards, as before.

### 4. VRF key and interface
29. Separate key per wallet/Vault/slot, no public export of private key.
30. Simplified save/restore buttons for Telegram encrypted copy, manual transfer under additional settings.
31. Password stays client side, same-wallet/slot/public-key check; wrong password rejected; no recovery without backup/password.
32. Existing monotonic snapshots, pending receipt synchronization, RPC priority, admission margin and cache guards retained; no artificial bypass of canonical checks.

### 5. Gas Pool, safety and rollout
33. Participant-funded operations, refund before archive, independent archive operator; top-up and automatic inbound-refund audit inherited. Large group root generation split into bounded steps. Actual transaction receipts still required for financial transitions.
34. RPC failover machinery retained; an independently functioning configured endpoint is required (not supplied in this package). Existing Stage 2.7 fallback settings copied if present. No guarantee of network latency, free unlimited RPC, or uninterrupted Storage.
35. Local contract/integration/regression tests, TypeScript build and isolated preview installer. Old balances and history remain on old contracts; no automatic migration. Live full-cycle Testnet, Telegram client, external storage, and server routing checks remain required before switching primary bot. No mainnet audit or 1000-user load certification.

## Independent check
From installed directory, download a block JSON from the block view. Obtain the expected block hash from trusted get_group on the canonical registry (not from the JSON itself):
```sh
/opt/glc-node24/bin/node scripts/verify-stage2-block.mjs FILE EXPECTED_ONCHAIN_HEX
```
For actual on-chain registration receipts:
```sh
/opt/glc-node24/bin/node --env-file=/etc/glc-stage28-preview.env scripts/resolve-stage28-admissions.mjs FILE EXPECTED_ONCHAIN_HEX 64
```
This scans bounded history, validates successful grant sender/body/LT/economics and returns tx_hash and lt. Missing archival records are marked unresolved; never inferred. The reference proves registration against prior locked stake, not a fictitious new deposit transfer. It is supplementary evidence; no dependency of refund or publication on RPC scanning.
