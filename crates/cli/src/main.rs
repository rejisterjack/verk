use std::path::PathBuf;

use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;
use verk_services::operations::{build_diagnostics_bundle, create_backup, restore_backup};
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
    /// Export TypeScript API contract definitions for the Vite desktop UI
    ExportTypes {
        #[arg(long, default_value = "ui/src/lib/generated-types.ts")]
        output: PathBuf,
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
            let restored = restore_backup(&file, &config.db_path).await?;
            println!("Restored database cleanly to {}", restored.display());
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
        Commands::ExportTypes { output } => {
            let ts = r#"// Generated by `verk export-types` from Rust domain & service contracts.
// Do not edit manually.

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export type IssueStatus = "BACKLOG" | "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";
export type Priority = "NONE" | "URGENT" | "HIGH" | "MEDIUM" | "LOW";
export type WorkflowStatusType =
  | "backlog"
  | "unstarted"
  | "started"
  | "completed"
  | "canceled"
  | "triage"
  | "duplicate";
export type RelationType =
  | "BLOCKS"
  | "BLOCKED_BY"
  | "RELATED"
  | "PARENT"
  | "CHILD"
  | "DUPLICATE"
  | "DUPLICATED_BY";

export interface ApiErrorBody {
  error: string;
  code:
    | "UNAUTHORIZED"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "VALIDATION_ERROR"
    | "CONFLICT"
    | "RATE_LIMITED"
    | "SERVICE_UNAVAILABLE"
    | "INTERNAL_ERROR";
  currentRevision?: number;
}

export interface UserDto {
  id: string;
  email: string;
  name: string | null;
  image?: string | null;
  createdAt?: string;
}

export interface TeamDto {
  id: string;
  name: string;
  slug: string;
  key: string;
  workspaceId: string;
  role: Role;
  triageEnabled: boolean;
  cyclesEnabled: boolean;
  estimateScale: string;
  createdAt: string;
}

export interface LabelDto {
  id: string;
  name: string;
  color: string;
  group?: string | null;
  isGroup?: boolean;
}

export interface IssueDto {
  id: string;
  teamId: string;
  number: number;
  identifier: string;
  title: string;
  description: string;
  status: IssueStatus;
  workflowStatusId: string | null;
  priority: Priority;
  priorityValue: number;
  priorityLabel: string;
  estimate: string;
  dueDate: string | null;
  startDate: string | null;
  visibility: "TEAM" | "RESTRICTED";
  order: number;
  revision: number;
  assigneeId: string | null;
  creatorId: string;
  cycleId: string | null;
  projectId: string | null;
  parentId: string | null;
  triageAt: string | null;
  archivedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  createdAt: string;
  updatedAt: string;
  labels: LabelDto[];
}

export interface WorkflowStatusDto {
  id: string;
  key: string;
  name: string;
  type: WorkflowStatusType;
  position: number;
  color: string;
  isDefault: boolean;
}

export interface CycleDto {
  id: string;
  name: string;
  number: number | null;
  startDate: string;
  endDate: string;
  isActive: boolean;
  pausedAt: string | null;
  archivedAt: string | null;
}

export interface ProjectDto {
  id: string;
  name: string;
  summary: string;
  status: string;
  leadId: string | null;
  startDate: string | null;
  targetDate: string | null;
  initiativeId: string | null;
  createdAt: string;
}

export interface DocumentDto {
  id: string;
  title: string;
  body: string;
  lifecycle: "DRAFT" | "IN_REVIEW" | "APPROVED" | "DEPRECATED" | "ARCHIVED";
  revision: number;
  projectId: string | null;
  updatedAt: string;
}

export interface NotificationDto {
  id: string;
  issueId: string | null;
  type: string;
  title: string;
  body: string;
  threadKey: string;
  readAt: string | null;
  snoozedUntil: string | null;
  archivedAt: string | null;
  surfacedAt: string;
  createdAt: string;
}
"#;
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&output, ts)?;
            println!("Exported TypeScript domain types to {}", output.display());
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
