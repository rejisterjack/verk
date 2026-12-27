use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;
use verk_services::operations::{build_diagnostics_bundle, create_backup, restore_offline};
use verk_services::{AppConfig, AppServices};

#[derive(Parser)]
#[command(
    name = "verk",
    about = "Verk local-first desktop & headless server CLI"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Run the headless local HTTP/GraphQL/MCP server on 127.0.0.1:23817
    Serve {
        #[arg(long)]
        port: Option<u16>,
    },
    /// Check data directory, SQLite integrity, migrations, and storage health
    Doctor,
    /// Create a consistent hot SQLite backup via VACUUM INTO
    Backup {
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// Verify and restore a SQLite backup (saves a pre-restore safety copy first)
    Restore {
        /// Path to the backup .db file
        file: PathBuf,
    },
    /// Run database migrations only
    Migrate,
    /// Export a redacted diagnostics ZIP bundle (contains zero secrets)
    Diagnostics {
        #[arg(long, default_value = "verk-diagnostics.zip")]
        output: PathBuf,
    },
    /// Export TypeScript contracts from canonical Rust DTOs for the UI and SDK
    ExportTypes {
        /// Write one file instead of the default UI and SDK outputs
        #[arg(long)]
        output: Option<PathBuf>,
        /// Fail if the requested generated file(s) are not byte-for-byte current
        #[arg(long)]
        check: bool,
    },
    /// Print or install one-click MCP client configuration for Cursor / Claude / Codex / VS Code
    SetupMcp {
        /// Target client: cursor, claude, codex, vscode
        #[arg(long, default_value = "cursor")]
        client: String,
        /// Team API key (`verk_...`)
        #[arg(long)]
        api_key: String,
        /// Write directly into the client's local MCP config file
        #[arg(long)]
        write: bool,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(filter)
        .init();

    let cli = Cli::parse();
    let mut config = AppConfig::from_env();

    match cli.command {
        Commands::Serve { port } => {
            if let Some(p) = port {
                anyhow::ensure!(
                    p == 23817 || (cfg!(debug_assertions) && p == 23819),
                    "Verk only serves on 127.0.0.1:23817"
                );
                config.port = p;
                config.base_url = format!("http://localhost:{p}");
            }
            let services = AppServices::initialize(config).await?;
            verk_server::serve(services, async {
                let _ = tokio::signal::ctrl_c().await;
            })
            .await?;
        }
        Commands::Doctor => {
            let services = AppServices::initialize(config.clone()).await?;
            let integrity = services.db.verify_integrity().await?;
            let jobs = verk_services::jobs::job_health(&services.db, None).await?;
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "ok": integrity.ok,
                    "version": env!("CARGO_PKG_VERSION"),
                    "dataDir": config.data_dir,
                    "dbPath": config.db_path,
                    "database": integrity,
                    "jobs": jobs,
                    "storageBytes": services.storage.total_bytes(),
                    "keyringAvailable": services.secrets.keyring_available(),
                }))?
            );
            if !integrity.ok {
                std::process::exit(1);
            }
        }
        Commands::Backup { output } => {
            let services = AppServices::initialize(config.clone()).await?;
            if let Some(dest) = output {
                services.db.backup_to(&dest).await?;
                println!("Backup written to {}", dest.display());
            } else {
                let rec = create_backup(&services.db, &config.backups_dir, "cli").await?;
                println!("{}", serde_json::to_string_pretty(&rec)?);
            }
        }
        Commands::Restore { file } => {
            config.ensure_dirs()?;
            config.ensure_dirs()?;
            if let Some(previous) = restore_offline(&file, &config.db_path)
                .await
                .map_err(anyhow::Error::msg)?
            {
                println!("Previous database preserved at {}", previous.display());
            }
            println!("Restored database to {}", config.db_path.display());
        }
        Commands::Migrate => {
            let services = AppServices::initialize(config.clone()).await?;
            let report = services.db.verify_integrity().await?;
            println!(
                "Database migrated cleanly ({} tables, integrity: {}).",
                report.table_count, report.integrity_check
            );
        }
        Commands::Diagnostics { output } => {
            let services = AppServices::initialize(config).await?;
            let bytes = build_diagnostics_bundle(
                &services.db,
                &services.config,
                &services.storage,
                &services.secrets,
            )
            .await?;
            std::fs::write(&output, bytes)?;
            println!(
                "Redacted diagnostics bundle written to {}",
                output.display()
            );
        }
        Commands::ExportTypes { output, check } => {
            let generated = generate_typescript_contracts()?;
            let outputs = output.map_or_else(
                || {
                    vec![
                        PathBuf::from("ui/src/lib/generated-types.ts"),
                        PathBuf::from("sdk/generated-types.ts"),
                    ]
                },
                |path| vec![path],
            );

            for output in outputs {
                if check {
                    let current = std::fs::read_to_string(&output).unwrap_or_default();
                    anyhow::ensure!(
                        current == generated,
                        "generated TypeScript contracts are stale: {}",
                        output.display()
                    );
                } else {
                    write_generated_file(&output, &generated)?;
                    println!("Exported TypeScript contracts to {}", output.display());
                }
            }
        }
        Commands::SetupMcp {
            client,
            api_key,
            write,
        } => {
            let url = format!("{}/api/mcp", config.base_url);
            let snippet = serde_json::json!({
                "mcpServers": {
                    "verk": {
                        "url": url,
                        "headers": {
                            "Authorization": format!("Bearer {api_key}")
                        }
                    }
                }
            });
            if write {
                let home = directories::BaseDirs::new()
                    .map(|b| b.home_dir().to_path_buf())
                    .unwrap_or_else(|| PathBuf::from("."));
                let target = match client.to_lowercase().as_str() {
                    "cursor" => home.join(".cursor").join("mcp.json"),
                    "claude" => home.join(".claude").join("mcp.json"),
                    "codex" => home.join(".codex").join("mcp.json"),
                    "vscode" => home.join(".vscode").join("mcp.json"),
                    other => anyhow::bail!("Unsupported client: {other}"),
                };
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let mut existing: serde_json::Value = if target.exists() {
                    serde_json::from_str(&std::fs::read_to_string(&target)?)
                        .unwrap_or_else(|_| serde_json::json!({}))
                } else {
                    serde_json::json!({})
                };
                if existing
                    .get("mcpServers")
                    .and_then(|v| v.as_object())
                    .is_none()
                {
                    existing["mcpServers"] = serde_json::json!({});
                }
                existing["mcpServers"]["verk"] = snippet["mcpServers"]["verk"].clone();
                std::fs::write(&target, serde_json::to_string_pretty(&existing)?)?;
                println!("Updated MCP config at {}", target.display());
            } else {
                println!("{}", serde_json::to_string_pretty(&snippet)?);
            }
        }
    }

    Ok(())
}

const DOMAIN_ENUMS: &str = include_str!("../../domain/src/enums.rs");
const SERVICE_AUTH: &str = include_str!("../../services/src/auth.rs");
const SERVICE_ISSUES: &str = include_str!("../../services/src/issues.rs");
const SERVICE_JOBS: &str = include_str!("../../services/src/jobs.rs");
const SERVICE_TEAMS: &str = include_str!("../../services/src/teams.rs");

fn write_generated_file(path: &Path, contents: &str) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, contents)?;
    Ok(())
}

fn generate_typescript_contracts() -> anyhow::Result<String> {
    let sources = [
        (
            DOMAIN_ENUMS,
            &[
                "Role",
                "IssueStatus",
                "WorkflowStatusType",
                "Priority",
                "RelationType",
            ][..],
        ),
        (SERVICE_AUTH, &["UserPublic", "AuthResult"][..]),
        (SERVICE_TEAMS, &["CreateTeamInput", "TeamSummary"][..]),
        (
            SERVICE_ISSUES,
            &["IssueDto", "CreateIssueInput", "UpdateIssueInput"][..],
        ),
        (
            SERVICE_JOBS,
            &["EnqueueJobInput", "JobSummary", "RunJobsReport"][..],
        ),
    ];
    let mut definitions = BTreeMap::new();

    for (source, selected) in sources {
        let file = syn::parse_file(source)?;
        for item in file.items {
            let name = match &item {
                syn::Item::Enum(item) => item.ident.to_string(),
                syn::Item::Struct(item) => item.ident.to_string(),
                _ => continue,
            };
            if selected.contains(&name.as_str()) {
                definitions.insert(name, item);
            }
        }
    }

    let mut output = String::from(
        "// Generated by `verk export-types` from canonical serializable Rust contracts.\n\
         // Run `verk export-types --check` to verify both checked-in copies.\n\
         // Do not edit manually.\n\n",
    );
    for (_, selected) in sources {
        for name in selected {
            let item = definitions
                .remove(*name)
                .ok_or_else(|| anyhow::anyhow!("canonical Rust contract {name} was not found"))?;
            render_typescript_item(&mut output, item)?;
        }
    }
    output.pop();
    Ok(output)
}

fn render_typescript_item(output: &mut String, item: syn::Item) -> anyhow::Result<()> {
    match item {
        syn::Item::Enum(item) => {
            let rename = serde_rename_all(&item.attrs)?;
            write!(output, "export type {} =", item.ident)?;
            for variant in &item.variants {
                anyhow::ensure!(variant.fields.is_empty(), "only unit enums can be exported");
                let value = rename_identifier(&variant.ident.to_string(), rename.as_deref());
                write!(output, "\n  | \"{value}\"")?;
            }
            output.push_str(";\n\n");
        }
        syn::Item::Struct(item) => {
            let fields = match item.fields {
                syn::Fields::Named(fields) => fields.named,
                _ => anyhow::bail!("only named-field structs can be exported"),
            };
            let rename = serde_rename_all(&item.attrs)?;
            let input = item.ident.to_string().ends_with("Input");
            writeln!(output, "export interface {} {{", item.ident)?;
            for field in fields {
                let rust_name = field.ident.expect("named field").to_string();
                let name = rename_identifier(&rust_name, rename.as_deref());
                let (ty, is_option) = typescript_type(&field.ty)?;
                writeln!(
                    output,
                    "  {name}{}: {ty};",
                    if input && is_option { "?" } else { "" }
                )?;
            }
            output.push_str("}\n\n");
        }
        _ => anyhow::bail!("unsupported canonical Rust contract"),
    }
    Ok(())
}

fn serde_rename_all(attrs: &[syn::Attribute]) -> anyhow::Result<Option<String>> {
    let mut rename = None;
    for attr in attrs.iter().filter(|attr| attr.path().is_ident("serde")) {
        attr.parse_nested_meta(|meta| {
            if meta.path.is_ident("rename_all") {
                rename = Some(meta.value()?.parse::<syn::LitStr>()?.value());
            }
            Ok(())
        })?;
    }
    Ok(rename)
}

fn rename_identifier(name: &str, rule: Option<&str>) -> String {
    let words: Vec<String> = name.split('_').flat_map(split_case_words).collect();
    match rule {
        Some("camelCase") => words
            .iter()
            .enumerate()
            .map(|(index, word)| {
                if index == 0 {
                    word.to_lowercase()
                } else {
                    capitalize(word)
                }
            })
            .collect(),
        Some("SCREAMING_SNAKE_CASE") => words.join("_").to_uppercase(),
        Some("lowercase") => words.join("").to_lowercase(),
        _ => name.to_string(),
    }
}

fn split_case_words(value: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    for character in value.chars() {
        if character.is_uppercase() && !current.is_empty() {
            words.push(current);
            current = String::new();
        }
        current.push(character);
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

fn capitalize(value: &str) -> String {
    let mut characters = value.chars();
    characters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(characters).collect()
    })
}

fn typescript_type(ty: &syn::Type) -> anyhow::Result<(String, bool)> {
    let syn::Type::Path(path) = ty else {
        anyhow::bail!("unsupported Rust contract type")
    };
    let segment = path.path.segments.last().expect("type path segment");
    let name = segment.ident.to_string();
    let inner = || -> anyhow::Result<&syn::Type> {
        let syn::PathArguments::AngleBracketed(arguments) = &segment.arguments else {
            anyhow::bail!("{name} requires one type argument")
        };
        let Some(syn::GenericArgument::Type(inner)) = arguments.args.first() else {
            anyhow::bail!("{name} requires one type argument")
        };
        Ok(inner)
    };
    match name.as_str() {
        "Option" => {
            let inner = typescript_type(inner()?)?.0;
            Ok((
                if inner.ends_with(" | null") {
                    inner
                } else {
                    format!("{inner} | null")
                },
                true,
            ))
        }
        "Vec" => {
            let element = typescript_type(inner()?)?.0;
            Ok((format!("{element}[]"), false))
        }
        "String" | "str" => Ok(("string".into(), false)),
        "bool" => Ok(("boolean".into(), false)),
        "i8" | "i16" | "i32" | "i64" | "isize" | "u8" | "u16" | "u32" | "u64" | "usize" | "f32"
        | "f64" => Ok(("number".into(), false)),
        "Value" => Ok(("unknown".into(), false)),
        _ => Ok((name, false)),
    }
}
