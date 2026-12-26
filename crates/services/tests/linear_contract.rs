use async_graphql_parser::parse_schema;
use sha2::{Digest, Sha256};

const PINNED_REVISION: &str = "aacef3137086c3c57fd854227919e997e58f62dc";
const PINNED_SHA256: &str = "c9392e267aef8f743afbbcf6113001612f877e436b7917149c9381c61cba481c";
const SCHEMA: &[u8] = include_bytes!("fixtures/linear/schema.graphql");
const README: &str = include_str!("fixtures/linear/README.md");
const LICENSE: &str = include_str!("fixtures/linear/LICENSE");

#[test]
fn pinned_linear_schema_is_byte_for_byte_authoritative() {
    assert_eq!(SCHEMA.len(), 1_637_466);
    assert_eq!(format!("{:x}", Sha256::digest(SCHEMA)), PINNED_SHA256);

    let schema = std::str::from_utf8(SCHEMA).expect("pinned schema is UTF-8");
    parse_schema(schema).expect("pinned schema is valid GraphQL SDL");
}

#[test]
fn pin_metadata_names_the_source_revision_digest_and_license() {
    assert!(README.contains("packages/sdk/src/schema.graphql"));
    assert!(README.contains(PINNED_REVISION));
    assert!(README.contains(PINNED_SHA256));
    assert!(README.contains("[LICENSE](LICENSE)"));
    assert!(LICENSE.starts_with("MIT License\n\nCopyright (c) 2019 Linear\n"));
}
