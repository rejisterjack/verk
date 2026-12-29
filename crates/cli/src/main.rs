use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;
use verk_services::operations::build_diagnostics_bundle;
use verk_services::{AppConfig, AppServices};

#[derive(Parser)]
#[command(
    name = "verk",
    about = "Verk PostgreSQL desktop and headless server CLI"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Sign in with Google and keep the local server running
    Login,
    /// Show how to end the active foreground session
    Logout,
    /// Run the headless local HTTP/GraphQL/MCP server on 127.0.0.1:23817
    Serve {
        #[arg(long)]
        port: Option<u16>,
    },
    /// Check data directory, PostgreSQL connectivity, migrations, and storage health
    Doctor,
    /// Create an encrypted PostgreSQL and object backup
    Backup {
        #[arg(long)]
        output: Option<PathBuf>,
    },
    /// Restore into a new empty PostgreSQL database and storage bucket
    Restore {
        /// Path to the backup .verkbackup file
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
    /// Print, install, or roll back MCP configuration for Cursor, Claude, Claude Code, Codex, VS Code, Windsurf, or PostQode
    SetupMcp {
        /// Target client: cursor, claude, claude-code, codex, vscode, windsurf, postqode
        #[arg(long, default_value = "cursor")]
        client: String,
        /// Team ID from MCP Hub. Required for repository configurations.
        #[arg(long)]
        team: Option<String>,
        /// Use this Git repository root instead of the user-wide configuration (OAuth only)
        #[arg(long, requires = "team")]
        repo: Option<PathBuf>,
        /// Write directly into the client's local MCP config file (with automatic backup & validation)
        #[arg(long, conflicts_with = "rollback")]
        write: bool,
        /// Restore the previous `.bak` MCP configuration file for this client
        #[arg(long)]
        rollback: bool,
    },
}

fn launch_link(setup: &verk_server::setup::Setup) {
    eprintln!("Open this single-use link locally within two minutes. Keep Verk running.");
    eprintln!("http://localhost:23817/#verk-setup={}", setup.launch_code());
}

async fn interactive(config: AppConfig) -> anyhow::Result<()> {
    config.ensure_dirs()?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:23817").await?;
    let setup = verk_server::setup::Setup::new(config);
    launch_link(&setup);
    let owner = setup.clone();
    setup
        .serve(listener, async move {
            tokio::select! { _=owner.signed_out()=>{}, _=tokio::signal::ctrl_c()=>{} }
        })
        .await
}

async fn maintenance(config: AppConfig) -> anyhow::Result<AppServices> {
    // Explicit operator inputs are confined to one-shot maintenance commands.
    if std::env::var_os("VERK_DATABASE_URL").is_some()
        || std::env::var_os("CREDENTIAL_ENCRYPTION_KEY").is_some()
    {
        return Ok(AppServices::initialize_operator(config).await?);
    }
    config.ensure_dirs()?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:23817").await?;
    let setup = verk_server::setup::Setup::new(config);
    launch_link(&setup);
    let owner = setup.clone();
    let task = tokio::spawn(setup.serve(listener, std::future::pending()));
    for _ in 0..9000 {
        if let Some(app) = owner.services() {
            task.abort();
            return Ok(app);
        }
        if task.is_finished() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    task.abort();
    anyhow::bail!("Sign-in expired. Run the command again.")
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
        Commands::Login => interactive(config).await?,
        Commands::Logout => {
            println!(
                "Sign out from Account in the running Verk window, or stop the foreground server with Ctrl+C. No local sign-in is saved."
            );
        }
        Commands::Serve { port } => {
            if let Some(p) = port {
                anyhow::ensure!(
                    p == 23817 || (cfg!(debug_assertions) && p == 23819),
                    "Verk only serves on 127.0.0.1:23817"
                );
                config.port = p;
                config.base_url = format!("http://localhost:{p}");
            }
            let services = if cfg!(debug_assertions) && config.port == 23819 {
                let mut test = AppServices::initialize_test().await?;
                if std::env::var_os("VERK_E2E_DATA_DIR").is_some() {
                    use std::io::Write;
                    let mut schema =
                        std::fs::File::create_new(config.data_dir.join("test-schema"))?;
                    schema.write_all(test.db.schema_name().as_bytes())?;
                }
                test.config = config.into();
                test
            } else {
                return interactive(config).await;
            };
            verk_server::serve(services, async {
                let _ = tokio::signal::ctrl_c().await;
            })
            .await?;
        }
        Commands::Doctor => {
            let services = maintenance(config.clone()).await?;
            let integrity = services.db.verify_integrity().await?;
            let jobs = verk_services::jobs::job_health(&services.db, None).await?;
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "ok": integrity.ok,
                    "version": env!("CARGO_PKG_VERSION"),
                    "dataDir": config.data_dir,
                    "backend":"postgresql",
                    "database": integrity,
                    "jobs": jobs,
                    "storageBytes": services.storage.total_bytes().await?,
                    "credentialPersistence": "memory",
                }))?
            );
            if !integrity.ok {
                std::process::exit(1);
            }
        }
        Commands::Backup { output } => {
            let services = maintenance(config.clone()).await?;
            let rec = verk_services::backup::create_backup(&services, output, "cli").await?;
            println!("{}", serde_json::to_string_pretty(&rec)?);
        }
        Commands::Restore { file } => {
            verk_services::backup::restore(&file).await?;
            println!("Restore verified. Sign in with the restored installation's owner account.");
        }
        Commands::Migrate => {
            let services = maintenance(config.clone()).await?;
            let report = services.db.verify_integrity().await?;
            println!(
                "Database migrated cleanly ({} tables, integrity: {}).",
                report.table_count, report.integrity_check
            );
        }
        Commands::Diagnostics { output } => {
            let services = maintenance(config).await?;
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
            team,
            repo,
            write,
            rollback,
        } => {
            use verk_services::mcp_hosts::{
                McpHost, install_with_backup, merge_entry, rollback_with_backup, team_entry,
            };
            let host = McpHost::parse(&client).map_err(anyhow::Error::msg)?;
            let home = directories::BaseDirs::new()
                .map(|b| b.home_dir().to_path_buf())
                .unwrap_or_else(|| PathBuf::from("."));
            let private_dir = repo.as_ref().map(|_| config.data_dir.as_path());
            let target = match repo {
                Some(root) => host
                    .repository_config(&root.canonicalize()?)
                    .map_err(anyhow::Error::msg)?,
                None => host.config_path(&home),
            };
            let entry = team_entry(host, &config.base_url, team.as_deref(), None)
                .map_err(anyhow::Error::msg)?;

            if rollback {
                let restored =
                    rollback_with_backup(&target, private_dir).map_err(anyhow::Error::msg)?;
                println!("Restored previous MCP config at {}", restored.display());
            } else if write {
                let outcome = install_with_backup(host, &target, entry, private_dir)
                    .map_err(anyhow::Error::msg)?;
                if let Some(bak) = outcome.backup {
                    println!(
                        "Updated MCP config at {} (backup saved to {})",
                        outcome.target.display(),
                        bak.display()
                    );
                } else {
                    println!("Updated MCP config at {}", outcome.target.display());
                }
            } else {
                let preview = team_entry(host, &config.base_url, team.as_deref(), None)
                    .map_err(anyhow::Error::msg)?;
                println!(
                    "{}",
                    merge_entry(host, "", &preview).map_err(anyhow::Error::msg)?
                );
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
