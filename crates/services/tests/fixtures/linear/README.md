# Linear's published GraphQL schema, pinned

`schema.graphql` is Linear's public schema exactly as published in
[linear/linear](https://github.com/linear/linear) at the revision below. It is the contract
the Linear importer is checked against, and the starting point of the Linear-compatible API.
It is MIT-licensed; the notice is in [LICENSE](LICENSE).

| | |
| --- | --- |
| Source | `packages/sdk/src/schema.graphql` in `linear/linear` |
| Revision | `aacef3137086c3c57fd854227919e997e58f62dc` |
| SHA-256 | `c9392e267aef8f743afbbcf6113001612f877e436b7917149c9381c61cba481c` |
| Pinned | 2026-12-18 |

`crates/services/tests/linear_contract.rs` checks the digest. The SDK test
`sdk/linear-documents.test.ts` validates the importer query against this schema. Nothing here is sent anywhere: it is
a local copy, so the check needs no network and no key. The file is marked `-text` in
`.gitattributes`, because a converted line ending would change the digest.

## Re-pinning

Linear changes its schema often. To move to a newer revision:

1. Download the file at the new revision and replace `schema.graphql` with it, bytes unchanged.
2. Update the revision and the SHA-256 here and `PINNED_SHA256` in the test
   (`sha256sum tests/fixtures/linear/schema.graphql`).
3. Run `bunx vitest run tests/unit/linear-contract.test.ts`. A document the importer sends
   that no longer validates is a broken import: fix the document and its reader in the same
   change.

The published schema can differ from what the deployed API accepts, so a read-only run
against the intended workspace is still needed before a migration.
