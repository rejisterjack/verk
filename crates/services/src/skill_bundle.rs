use std::io::Write;

use verk_domain::{DomainError, DomainResult};

pub const VERK_SKILL_MD: &str = include_str!("../../../.agents/skills/verk/SKILL.md");
pub const VERK_SKILL_MCP_OPS: &str =
    include_str!("../../../.agents/skills/verk/references/mcp-operations.md");
pub const VERK_SKILL_DOMAIN_MODEL: &str =
    include_str!("../../../.agents/skills/verk/references/domain-model.md");
pub const VERK_SKILL_DEVELOPMENT: &str =
    include_str!("../../../.agents/skills/verk/references/development.md");
pub const VERK_SKILL_OPENAI_YAML: &str =
    include_str!("../../../.agents/skills/verk/agents/openai.yaml");

/// Returns all files belonging to the canonical `verk` AI agent skill package.
pub fn skill_bundle_files() -> &'static [(&'static str, &'static str)] {
    &[
        ("SKILL.md", VERK_SKILL_MD),
        ("references/mcp-operations.md", VERK_SKILL_MCP_OPS),
        ("references/domain-model.md", VERK_SKILL_DOMAIN_MODEL),
        ("references/development.md", VERK_SKILL_DEVELOPMENT),
        ("agents/openai.yaml", VERK_SKILL_OPENAI_YAML),
    ]
}

/// Builds a portable `verk-skill.zip` archive containing the `verk/` skill directory.
pub fn build_skill_zip() -> DomainResult<Vec<u8>> {
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut cursor);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (rel_path, content) in skill_bundle_files() {
            zip.start_file(format!("verk/{rel_path}"), opts)
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            zip.write_all(content.as_bytes())
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
        zip.finish()
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    Ok(cursor.into_inner())
}
