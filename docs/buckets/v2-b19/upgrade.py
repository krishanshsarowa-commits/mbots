"""Exercise real packaged Windows B7 (schema 8), B.18 (schema 23), and B.19 candidate (schema 24)
executables with strictly isolated, disposable data:
1. 23 -> 24 -> restored 23: populate all 46 B.18 tables (including remote_route_configs,
   local_device_identity, pairing_invites, paired_computers, network_activity_log,
   remote_computer_accounts, remote_jobs, remote_job_events, crm_*, library_*, usage_*,
   and automations) under real archived B.18, upgrade directly under packaged B.19 candidate,
   verify all 46 prior tables are untouched, verify all 47 total tables and all 83 schema indexes
   (80 prior + 3 new B.19 workload queue indexes), verify existing bots default strictly to
   computer_assignment_mode='pinned' and local_device_identity.auto_distribute_enabled=0,
   persist B.19 workload_queue_items + Auto bot assignment + auto_distribute_enabled=1 across
   candidate reopen, then restore untouched v23 backup cleanly (no stale WAL/SHM) and reopen
   with archived B.18.
2. 8 -> 24 -> restored 8: launch real B7 (commit 9655da97), populate all 16 schema-8 tables,
   back up, upgrade directly under packaged B.19 candidate (8 -> 9 -> ... -> 24), reopen
   candidate, then restore untouched v8 backup cleanly and relaunch real B7.
3. Enforce disposable fixture root, scrubbed allowlisted env, scrubbed PATH excluding real CLI
   binaries, isolated WebView2 & CLI env vars, and clean temp cleanup.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing

EXPECTED_B18_SHA256 = "fd39112c814ee96d6e40c55fb3ce2cbc4e9b19088e54be11dbe5a9eb1d2ff3ec"

WINDOWS_SAFE_ENV_KEYS = (
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "SYSTEMDRIVE",
    "PATHEXT",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "OS",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
)

POSIX_SAFE_ENV_KEYS = (
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "USER",
    "LOGNAME",
    "SHELL",
    "GDK_BACKEND",
    "WEBKIT_DISABLE_COMPOSITING_MODE",
    "WEBKIT_DISABLE_DMABUF_RENDERER",
    "LIBGL_ALWAYS_SOFTWARE",
    "NO_AT_BRIDGE",
    "GTK_THEME",
)

EXPECTED_V24_INDEXES = (
    # Migration 10 & 11 indexes
    "idx_usage_records_source_dedup",
    "idx_usage_records_started",
    "idx_usage_records_source_account",
    "idx_usage_records_session_overlap",
    "idx_provider_quota_account",
    "idx_usage_budgets_enabled_scope",
    "idx_usage_budget_alerts_open",
    "idx_usage_records_account_time",
    "idx_usage_records_bot_time",
    "idx_usage_records_provider_time",
    "idx_usage_records_computer_time",
    "idx_usage_records_model_time",
    "idx_usage_records_source_started",
    "idx_usage_records_created",
    "idx_usage_records_mbots_overlap",
    # Migration 14 Library indexes
    "idx_library_items_storage_rel",
    "idx_library_items_updated",
    "idx_library_items_category",
    "idx_library_items_folder",
    "idx_library_items_minion",
    "idx_library_items_source",
    "idx_library_items_workflow",
    "idx_library_items_automation",
    "idx_library_items_archived",
    # Migration 15 Versions & Knowledge indexes
    "idx_library_items_scope",
    "idx_library_versions_item",
    "idx_library_grants_item",
    "idx_library_grants_target",
    "idx_library_access_events_item",
    "idx_library_access_events_minion",
    # Migration 16 Calendar occurrence identity indexes
    "idx_automation_runs_occurrence",
    "idx_automation_runs_scheduled_for",
    # Migration 17 CRM Contacts, Companies & History indexes
    "idx_crm_companies_norm_domain",
    "idx_crm_companies_norm_name",
    "idx_crm_companies_updated",
    "idx_crm_contacts_company",
    "idx_crm_contacts_norm_email",
    "idx_crm_contacts_norm_phone",
    "idx_crm_contacts_norm_name",
    "idx_crm_contacts_updated",
    "idx_crm_activities_contact_time",
    "idx_crm_activities_company_time",
    "idx_crm_activities_external_dedup",
    "idx_crm_activities_library_item",
    "idx_crm_activities_thread",
    # Migration 18 Leads, Deals & Stages indexes
    "idx_crm_stages_order",
    "idx_crm_deals_stage_pos",
    "idx_crm_deals_owner",
    "idx_crm_deals_company",
    "idx_crm_deals_contact",
    "idx_crm_deals_close_date",
    "idx_crm_activities_deal_time",
    # Migration 19 Automated Follow-Ups indexes
    "idx_crm_followups_due",
    "idx_crm_followups_deal",
    "idx_crm_followups_contact",
    "idx_crm_followups_company",
    "idx_crm_followup_decisions_fid",
    "idx_crm_followup_deliveries_fid",
    "idx_crm_followup_one_delivery",
    # Migration 20 AI Research, Lead Scoring & Reports indexes
    "idx_crm_research_deal",
    "idx_crm_research_company",
    "idx_crm_research_contact",
    "idx_crm_research_source_ref",
    "idx_crm_lead_scores_updated",
    "idx_crm_score_audit_deal",
    # Migration 21 Local-Network Computer Pairing & Activity Log indexes
    "idx_pairing_invites_expires",
    "idx_pairing_invites_hash",
    "idx_paired_computers_relation",
    "idx_paired_computers_status",
    "idx_network_activity_created",
    "idx_network_activity_device",
    # Migration 22 Remote Bot Execution & Usage Reconciliation indexes
    "idx_usage_records_remote_job",
    "idx_remote_accounts_computer",
    "idx_remote_jobs_computer_status",
    "idx_remote_jobs_thread",
    "idx_remote_jobs_minion",
    "idx_remote_jobs_idempotency",
    "idx_remote_job_events_job",
    # Migration 23 Optional Tailscale & Cloudflare Routes indexes
    "idx_pairing_invites_route",
    "idx_network_activity_route",
    # Migration 24 Automatic Workload Distribution indexes
    "idx_workload_queue_status",
    "idx_workload_queue_computer",
    "idx_workload_queue_idempotency",
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def make_disposable_root(prefix: str) -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "mbots-upgrade-verify"
    else:
        base = Path.home() / ".cache" / "mbots-upgrade-verify"
    base.mkdir(parents=True, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix=prefix, dir=str(base)))
    if os.name != "nt":
        os.chmod(root, 0o700)
    return root


def isolated_env(root: Path, ready: Path, seed: bool = False) -> dict:
    for folder in (
        "db",
        "bots",
        "data",
        "cache",
        "state",
        "home",
        "config",
        "tmp",
        "webview2",
        "mock-bin",
        "cli/codex",
        "cli/claude",
        "cli/opencode",
        "cli/antigravity",
    ):
        d = root / folder
        d.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            os.chmod(d, 0o700)

    if os.name == "nt":
        env = {k: os.environ[k] for k in WINDOWS_SAFE_ENV_KEYS if k in os.environ}
        sys_root = os.environ.get("SYSTEMROOT", r"C:\Windows")
        env["PATH"] = f"{root / 'mock-bin'};{sys_root}\\System32;{sys_root}"
        env["TEMP"] = str(root / "tmp")
        env["TMP"] = str(root / "tmp")
        env["WEBVIEW2_USER_DATA_FOLDER"] = str(root / "webview2")
    else:
        env = {k: os.environ[k] for k in POSIX_SAFE_ENV_KEYS if k in os.environ}
        env["PATH"] = f"{root / 'mock-bin'}:/usr/bin:/bin"
        env["TMPDIR"] = str(root / "tmp")

    env.update(
        MBOTS_DATA_DIR=str(root / "db"),
        MBOTS_MINIONS_ROOT=str(root / "bots"),
        MBOTS_PERF_OUT=str(ready),
        MBOTS_PERF_EXIT="1",
        HOME=str(root / "home"),
        XDG_CONFIG_HOME=str(root / "config"),
        XDG_DATA_HOME=str(root / "data"),
        XDG_CACHE_HOME=str(root / "cache"),
        XDG_STATE_HOME=str(root / "state"),
        CODEX_HOME=str(root / "cli" / "codex"),
        CLAUDE_CONFIG_DIR=str(root / "cli" / "claude"),
        OPENCODE_CONFIG_DIR=str(root / "cli" / "opencode"),
        ANTIGRAVITY_HOME=str(root / "cli" / "antigravity"),
        MBOTS_CLI_CODEX=str(root / "mock-bin" / "no-codex"),
        MBOTS_CLI_CLAUDE=str(root / "mock-bin" / "no-claude"),
        MBOTS_CLI_OPENCODE=str(root / "mock-bin" / "no-opencode"),
        MBOTS_CLI_ANTIGRAVITY=str(root / "mock-bin" / "no-agy"),
        MBOTS_CLI_TAILSCALE=str(root / "mock-bin" / "no-tailscale"),
        MBOTS_CLI_CLOUDFLARED=str(root / "mock-bin" / "no-cloudflared"),
    )
    if seed:
        env["MBOTS_DEV_SEED_MINIONS"] = "50"
    return env


def launch(binary: Path, root: Path, seed: bool = False) -> Path:
    ready = root / "ready.json"
    ready.unlink(missing_ok=True)
    env = isolated_env(root, ready, seed=seed)
    subprocess.run([str(binary)], env=env, check=True, timeout=90)
    payload = json.loads(ready.read_text(encoding="utf-8"))
    assert payload["startup_ms"] > 0, f"Invalid startup payload: {payload}"
    return root / "db" / "mbots.db"


def workspace_file_hashes(bots_root: Path) -> dict:
    hashes = {}
    for folder in sorted(bots_root.iterdir()):
        if not folder.is_dir() or folder.name.startswith("."):
            continue
        for name in ("AGENTS.md", "MEMORY.md", "RUN-LOG.md"):
            f = folder / name
            if f.is_file():
                hashes[f"{folder.name}/{name}"] = sha256_file(f)
        if len(hashes) >= 15:
            break
    assert hashes, "Expected representative bot workspace files"
    return hashes


def check_version(db: sqlite3.Connection) -> int:
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    return db.execute("PRAGMA user_version").fetchone()[0]


def compare_tables_exact(
    old: sqlite3.Connection,
    new: sqlite3.Connection,
    expected_table_count: int,
    allowed_extra_settings: set | None = None,
) -> dict:
    tables = [
        r[0]
        for r in old.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    ]
    assert len(tables) == expected_table_count, (
        f"Expected {expected_table_count} tables, got {len(tables)}: {sorted(tables)}"
    )
    counts = {}
    for table in tables:
        cols = ",".join('"' + r[1] + '"' for r in old.execute(f'PRAGMA table_info("{table}")'))
        select = f'SELECT {cols} FROM "{table}"'
        old_rows = old.execute(select).fetchall()
        new_rows = new.execute(select).fetchall()
        assert old_rows, f"Table {table} must be populated before upgrade"
        if table == "settings" and allowed_extra_settings:
            expected_settings = set(old_rows) | allowed_extra_settings
            assert set(new_rows) == expected_settings, (
                f"Settings drifted beyond documented backfills: old={old_rows!r} new={new_rows!r}"
            )
        else:
            assert sorted(old_rows, key=repr) == sorted(new_rows, key=repr), (
                f"Table {table} drifted across migration: old={old_rows!r} new={new_rows!r}"
            )
        counts[table] = len(old_rows)
    return counts


def verify_v24_schema_objects(conn: sqlite3.Connection):
    tables = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    assert len(tables) == 47, f"Expected 47 tables at schema 24, got {len(tables)}: {sorted(tables)}"
    for req in (
        "local_device_identity",
        "pairing_invites",
        "paired_computers",
        "network_activity_log",
        "remote_computer_accounts",
        "remote_jobs",
        "remote_job_events",
        "remote_route_configs",
        "workload_queue_items",
    ):
        assert req in tables, f"Missing table {req}"
    minion_cols = {r[1] for r in conn.execute('PRAGMA table_info("minions")')}
    assert "computer_assignment_mode" in minion_cols, f"Missing minions.computer_assignment_mode: {minion_cols}"
    ident_cols = {r[1] for r in conn.execute('PRAGMA table_info("local_device_identity")')}
    assert "auto_distribute_enabled" in ident_cols, f"Missing local_device_identity.auto_distribute_enabled: {ident_cols}"
    assert "max_concurrent_jobs" in ident_cols, f"Missing local_device_identity.max_concurrent_jobs: {ident_cols}"
    peer_cols = {r[1] for r in conn.execute('PRAGMA table_info("paired_computers")')}
    assert "auto_eligible" in peer_cols, f"Missing paired_computers.auto_eligible: {peer_cols}"
    assert "max_concurrent_jobs" in peer_cols, f"Missing paired_computers.max_concurrent_jobs: {peer_cols}"
    indexes = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        )
    }
    assert len(EXPECTED_V24_INDEXES) == 83
    for idx in EXPECTED_V24_INDEXES:
        assert idx in indexes, f"Missing index {idx}; present={sorted(indexes)}"


def populate_schema8(db: sqlite3.Connection) -> tuple[str, str]:
    db.execute("PRAGMA foreign_keys = ON")
    bot, second = [row[0] for row in db.execute("SELECT id FROM minions ORDER BY id LIMIT 2")]
    thread = db.execute("SELECT id FROM threads WHERE minion_id = ?", (bot,)).fetchone()[0]
    db.executemany(
        "INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)",
        [
            ("default_provider", "codex"),
            ("backup_provider", "claude"),
            ("theme", "dark"),
        ],
    )
    db.execute(
        """UPDATE minions SET provider_id='codex', model_id='gpt-5',
           backup_provider_id='claude', backup_model_id='claude-sonnet-4' WHERE id=?""",
        (bot,),
    )
    db.execute(
        "UPDATE threads SET cli_provider='codex', cli_session_id='sess-v8-real-1' WHERE id=?",
        (thread,),
    )
    db.execute(
        "INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('msg1',?,'user','Hi from real B7',1)",
        (thread,),
    )
    db.execute(
        """INSERT INTO delegations(id,parent_thread_id,parent_message_id,from_minion_id,to_minion_id,
           to_minion_name,to_role_name,to_character_id,to_palette_id,task,status,created_at)
           VALUES('d1',?,'msg1',?,?,'Mochi','Sales','mochi','mint','Check','completed',1)""",
        (thread, bot, second),
    )
    db.execute("INSERT INTO channels(id,name,created_at,updated_at) VALUES('c1','Team',1,1)")
    db.execute("INSERT INTO channel_members VALUES('c1',?,1)", (bot,))
    db.execute(
        "INSERT INTO channel_messages(id,channel_id,sender_type,sender_name,content,created_at) VALUES('cm1','c1','user','Owner','Hi',1)"
    )
    db.execute(
        "INSERT INTO connected_apps(id,kind,slug,name,status,created_at,updated_at) VALUES('app1','composio','gmail','Gmail','connected',1,1)"
    )
    db.execute("INSERT INTO minion_app_permissions VALUES(?,'app1','read_only',1)", (bot,))
    db.execute(
        """INSERT INTO action_approvals(id,thread_id,minion_id,minion_name,app_id,app_name,
           tool_name,action_title,status,created_at) VALUES('ap1',?,?,'Bramble','app1','Gmail','draft','Draft','declined',1)""",
        (thread, bot),
    )
    db.execute("INSERT INTO minion_browser_settings VALUES(?,'off',0,'',1)", (bot,))
    db.execute(
        "INSERT INTO browser_workflows(id,minion_id,name,created_at,updated_at) VALUES('bw1',?,'Flow',1,1)",
        (bot,),
    )
    db.execute(
        "INSERT INTO automations(id,minion_id,name,prompt,workflow_id,enabled,created_at,updated_at) VALUES('au1',?,'Daily','Check','bw1',0,1,1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,status,
           summary_markdown,started_at,completed_at) VALUES('ar1','au1',?,'Bramble','Daily','completed','Done',1,2)""",
        (bot,),
    )
    db.commit()
    return bot, thread


def populate_schema23(db: sqlite3.Connection) -> tuple[str, str, str]:
    """Populate all 46 B.18 tables including LAN pairing, remote execution, and remote routes."""
    db.execute("PRAGMA foreign_keys = ON")
    bot, second = [row[0] for row in db.execute("SELECT id FROM minions ORDER BY id LIMIT 2")]
    thread = db.execute("SELECT id FROM threads WHERE minion_id = ?", (bot,)).fetchone()[0]
    db.execute(
        """INSERT INTO provider_accounts
           (id, computer_id, provider_id, name, profile_kind, profile_slug, default_model, enabled, auto_eligible, created_at, updated_at)
           VALUES ('acct-work', 'local', 'claude', 'Claude · Work', 'isolated', 'claude-work-1', 'sonnet', 1, 1, 1, 1)"""
    )
    db.executemany(
        "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
        [
            ("default_provider", "claude"),
            ("default_provider_account_id", "acct-work"),
            ("backup_provider", "opencode"),
            ("backup_provider_account_id", "sys-opencode"),
            ("auto_cost_preference", "balanced"),
            ("library_view_mode", "list"),
            ("calendar_view_mode", "week"),
            ("crm_deals_view_mode", "board"),
            ("theme", "dark"),
        ],
    )
    db.execute(
        """UPDATE minions SET model_selection_mode='fixed', provider_id='claude', provider_account_id='acct-work', model_id='sonnet',
           reasoning_effort='high', backup_provider_id='opencode', backup_provider_account_id='sys-opencode',
           assigned_computer_id='dev-linux-peer-1', remote_account_id='claude-studio-pro'
           WHERE id=?""",
        (bot,),
    )
    db.execute(
        "UPDATE minions SET model_selection_mode='auto', provider_id=NULL, provider_account_id=NULL, model_id=NULL, reasoning_effort=NULL WHERE id=?",
        (second,),
    )
    db.execute(
        "UPDATE threads SET cli_provider='claude', cli_account_id='acct-work', cli_session_id='sess-v23-1' WHERE id=?",
        (thread,),
    )
    db.execute(
        """INSERT INTO messages(id,thread_id,role,content,selection_mode,selection_reason,created_at)
           VALUES('msg',?,'user','Review Q4 plan','fixed',NULL,1)""",
        (thread,),
    )
    db.execute(
        """INSERT INTO delegations(id,parent_thread_id,parent_message_id,from_minion_id,to_minion_id,
           to_minion_name,to_role_name,to_character_id,to_palette_id,task,status,created_at)
           VALUES('d',?,'msg',?,?,'Bramble','Sales','bramble','sky','Review','completed',1)""",
        (thread, bot, second),
    )
    db.execute("INSERT INTO channels(id,name,created_at,updated_at) VALUES('c','Review',1,1)")
    db.execute("INSERT INTO channel_members VALUES('c',?,1)", (bot,))
    db.execute(
        "INSERT INTO channel_messages(id,channel_id,sender_type,sender_name,content,created_at) VALUES('m','c','user','Owner','Hello',1)"
    )
    db.execute(
        "INSERT INTO connected_apps(id,kind,slug,name,status,created_at,updated_at) VALUES('app','composio','gmail','Gmail','connected',1,1)"
    )
    db.execute(
        "INSERT INTO minion_app_permissions(minion_id,app_id,access_mode,updated_at) VALUES(?,'app','read_only',1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO action_approvals(id,thread_id,minion_id,minion_name,app_id,app_name,
           tool_name,action_title,status,created_at) VALUES('a',?,?,'Sales','app','Gmail','gmail_send_email','Send Quote','completed',1)""",
        (thread, bot),
    )
    db.execute(
        "INSERT INTO minion_browser_settings(minion_id,access_mode,updated_at) VALUES(?,'off',1)",
        (bot,),
    )
    db.execute(
        "INSERT INTO browser_workflows(id,minion_id,name,created_at,updated_at) VALUES('w',?,'Sales',1,1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO automations(id,minion_id,name,prompt,workflow_id,schedule_kind,schedule_time,
           schedule_days_json,enabled,created_at,updated_at)
           VALUES('s',?,'Month-end sales','Summarize','w','monthly','09:00','[31]',0,1,1)""",
        (bot,),
    )
    db.execute(
        """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,trigger_kind,status,
           summary_markdown,selection_mode,occurrence_key,scheduled_for_at,started_at,completed_at)
           VALUES('r','s',?,'Sales','Month-end sales','scheduled','completed','Done','auto','auto:s:1797300000000',1797300000000,1,2)""",
        (bot,),
    )
    db.execute(
        """INSERT INTO usage_records
           (id, source, computer_id, provider_id, account_id, account_name_snapshot, model_id,
            attempt_kind, attempt_number, status, minion_id, minion_name_snapshot, thread_id,
            external_session_id, dedup_key, uncached_input_tokens, cache_read_tokens, cache_write_tokens,
            output_tokens, reasoning_tokens, usage_coverage, estimated_cost_usd, estimated_cache_savings_usd,
            reported_cost_usd, pricing_version, selection_mode, remote_job_id, started_at, completed_at, duration_ms, created_at)
           VALUES ('ur-1','mbots','dev-linux-peer-1','claude','claude-studio-pro','Claude · Studio Pro','sonnet','chat',1,'completed',
                   ?,'Bramble',?,'rjob-1','remote-job:rjob-1',300,150,0,120,0,'measured',0.012,0.002,0.012,'2026-12-v1','fixed','rjob-1',
                   1797300000000,1797300002000,2000,1797300002000)""",
        (bot, thread),
    )
    db.execute(
        """INSERT INTO provider_history_access
           (computer_id, account_id, provider_id, enabled, consent_granted_at, last_import_at,
            last_import_status, last_import_note, last_added_count, last_skipped_duplicate_count,
            last_skipped_overlap_count, updated_at)
           VALUES ('local','sys-codex','codex',1,1797300000000,1797300025000,'ok','Imported 1',1,0,0,1797300025000)"""
    )
    db.execute(
        """INSERT INTO provider_quota_snapshots
           (id, computer_id, provider_id, account_id, vendor_account_fingerprint, plan_label,
            window_label, used_percent, resets_at, status, note, captured_at)
           VALUES ('qs-1','local','claude','acct-work',?,'Pro','5-hour window',30.0,1797318000000,'available',NULL,1797300026000)""",
        ("sha256:" + "b" * 64,),
    )
    db.execute(
        """INSERT INTO usage_budgets
           (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
           VALUES ('bud-active','workspace','','mbots','estimated_usd','month',500000000,80,1,1797300050000,1797300050000)"""
    )
    db.execute(
        """INSERT INTO usage_budget_alerts
           (id, budget_id, period_key, triggered_at, acknowledged_at)
           VALUES ('bal-ack-hist','bud-active','month:2026-11',1793500010000,1793500020000)"""
    )
    db.execute(
        "INSERT INTO library_folders(id, name, parent_id, created_at, updated_at) VALUES('f-sales', 'Sales & Pricing', NULL, 1000, 1000)"
    )
    db.execute(
        """INSERT INTO library_items(
            id, title, filename, ext, file_category, mime_type, byte_size, sha256,
            source_kind, storage_kind, rel_path, folder_id,
            minion_id, minion_name_snapshot, minion_role_snapshot, minion_archived,
            thread_id, workflow_id, workflow_name_snapshot, snippet, missing_on_disk,
            current_version, knowledge_scope, requires_isolation,
            created_at, updated_at, modified_at
        ) VALUES (
            'li-price', 'Northstar Price Sheet', 'Northstar-Price-Sheet.csv', 'csv', 'spreadsheet', 'text/csv', 158, 'sha111',
            'upload', 'managed_upload', '.library/versions/li-price/v1/Northstar-Price-Sheet.csv', 'f-sales',
            NULL, NULL, NULL, 0,
            NULL, NULL, NULL, 'Enterprise $36500/yr', 0,
            1, 'selected', 1,
            1000, 1000, 1000
        )"""
    )
    db.execute(
        """INSERT INTO library_item_versions(
            id, item_id, version_number, filename, ext, file_category, mime_type, byte_size, sha256,
            storage_kind, rel_path, snippet, change_note, restored_from_version, created_by, created_at
        ) VALUES (
            'ver-1', 'li-price', 1, 'Northstar-Price-Sheet.csv', 'csv', 'spreadsheet', 'text/csv', 158, 'sha111',
            'managed_upload', '.library/versions/li-price/v1/Northstar-Price-Sheet.csv', 'Enterprise $36500/yr',
            'Initial Q4 sheet', NULL, 'owner', 1000
        )"""
    )
    db.execute(
        "INSERT INTO library_item_grants(id, item_id, grant_kind, target_id, created_at) VALUES('g-sales', 'li-price', 'role', 'sales', 1001)"
    )
    db.execute(
        """INSERT INTO library_access_events(
            id, item_id, item_title_snapshot, version_number, minion_id, minion_name_snapshot,
            role_name_snapshot, action, outcome, provider_id, reason, thread_id, message_id, created_at
        ) VALUES (
            'ev-1', 'li-price', 'Northstar Price Sheet', 1, ?, 'Bramble',
            'Sales Executive', 'read', 'allowed', 'claude', 'Permitted for Bramble', ?, 'msg', 1002
        )""",
        (bot, thread),
    )
    db.execute(
        """INSERT INTO crm_companies(
            id, name, normalized_name, domain, normalized_domain, industry, location,
            summary, owner_minion_id, archived, created_at, updated_at
        ) VALUES (
            'co-ns', 'Northstar Studio', 'northstar studio', 'northstar.studio', 'northstar.studio',
            'Design Systems', 'San Francisco', 'Enterprise account', ?, 0, 2000, 2000
        )""",
        (bot,),
    )
    db.execute(
        """INSERT INTO crm_contacts(
            id, company_id, full_name, normalized_name, job_title, email, normalized_email,
            consent_status, notes_summary, owner_minion_id, archived, created_at, updated_at
        ) VALUES (
            'ct-sarah', 'co-ns', 'Sarah Chen', 'sarah chen', 'Founder',
            'sarah@northstar.studio', 'sarah@northstar.studio', 'opted_in',
            'Primary champion', ?, 0, 2001, 2001
        )""",
        (bot,),
    )
    db.execute(
        """INSERT INTO crm_deals(
            id, title, normalized_title, company_id, primary_contact_id,
            stage_id, stage_position, amount_minor, currency, manual_probability,
            expected_close_date, closed_at, close_reason, owner_minion_id,
            owner_minion_name_snapshot, owner_minion_role_snapshot,
            next_step, summary, archived, created_at, updated_at
        ) VALUES (
            'deal-ns-50', 'Northstar 50-Seat Expansion', 'northstar 50-seat expansion',
            'co-ns', 'ct-sarah', 'stage-proposal', 0, 3650000, 'USD', 65,
            '2027-03-31', NULL, '', ?, 'Bramble', 'Sales Executive',
            'Send volume discount follow-up', 'Enterprise expansion', 0, 2005, 2005
        )""",
        (bot,),
    )
    db.execute(
        """INSERT INTO crm_activities(
            id, company_id, contact_id, deal_id, kind, direction, title, body, author_kind, author_name,
            occurred_at, created_at, updated_at
        ) VALUES (
            'act-note', 'co-ns', 'ct-sarah', 'deal-ns-50', 'call', 'internal', 'Q1 Call',
            'Requested 50-seat quote', 'owner', 'Owner', 2010, 2010, 2010
        )"""
    )
    db.execute(
        """INSERT INTO crm_followups(
            id, occurrence_key, deal_id, company_id, contact_id, minion_id,
            minion_name_snapshot, minion_role_snapshot, due_at, status, channel_kind,
            app_id, recipient_name, recipient_email, subject, body, attachments_json,
            draft_revision, draft_hash, approved_revision, approved_hash, approved_at,
            stopped_reason, stopped_at, delivered_at, last_error, created_at, updated_at
        ) VALUES (
            'fup-1', 'followup:fup-1', 'deal-ns-50', 'co-ns', 'ct-sarah', ?,
            'Bramble', 'Sales Executive', 1800000000000, 'delivered', 'test_inbox',
            NULL, 'Sarah Chen', 'sarah@northstar.studio',
            'Northstar Pricing Follow-up', 'Revised 50-seat volume discount.',
            '[]', 2, 'hash-v2', 2, 'hash-v2', 4002, '', NULL, 4003, NULL, 4000, 4003
        )""",
        (bot,),
    )
    db.execute(
        """INSERT INTO crm_followup_decisions(
            id, followup_id, draft_revision, draft_hash, decision, note, decided_by, decided_at
        ) VALUES
            ('dec-1', 'fup-1', 1, 'hash-v1', 'rejected', 'Add 50-seat discount', 'owner', 4001),
            ('dec-2', 'fup-1', 2, 'hash-v2', 'approved', 'Approved v2', 'owner', 4002)"""
    )
    db.execute(
        """INSERT INTO crm_followup_deliveries(
            id, followup_id, draft_revision, draft_hash, channel_kind, app_id,
            app_name_snapshot, recipient_name, recipient_email, subject, body,
            attachments_json, consent_snapshot, status, delivery_ref, error_message, delivered_at
        ) VALUES (
            'del-1', 'fup-1', 2, 'hash-v2', 'test_inbox', NULL,
            'Local Test Inbox', 'Sarah Chen', 'sarah@northstar.studio',
            'Northstar Pricing Follow-up', 'Revised 50-seat volume discount.',
            '[]', 'opted_in', 'delivered', 'test-inbox:del-1', NULL, 4003
        )"""
    )
    db.execute(
        """INSERT INTO crm_research_notes(
            id, deal_id, company_id, contact_id, category, fact_title, fact_summary,
            confidence, source_kind, source_label, source_ref, source_version_number,
            author_kind, author_name, minion_id, verified_by_owner, created_at, updated_at
        ) VALUES (
            'rn-1', 'deal-ns-50', 'co-ns', 'ct-sarah', 'budget_signal',
            'Q1 budget confirmed by CFO', 'CFO signed off on 50-seat budget.',
            'high', 'library_file', 'Northstar Price Sheet', 'li-price', 1,
            'owner', 'Owner', ?, 1, 5000, 5001
        )""",
        (bot,),
    )
    db.execute(
        """INSERT INTO crm_lead_scores(
            deal_id, suggested_score, score_band, factors_json,
            owner_override_score, owner_override_reason, owner_override_at,
            computed_at, updated_at
        ) VALUES (
            'deal-ns-50', 78, 'high', '[]', 92, 'Founder committed on call', 5002, 5001, 5002
        )"""
    )
    db.execute(
        """INSERT INTO crm_score_audit_events(
            id, deal_id, event_kind, previous_score, new_score, suggested_score,
            note, actor_name, created_at
        ) VALUES (
            'aud-1', 'deal-ns-50', 'score_overridden', 78, 92, 78,
            'Founder committed on call', 'Owner', 5002
        )"""
    )
    # B.16 LAN pairing tables
    db.execute(
        """INSERT OR REPLACE INTO local_device_identity(
            id, device_id, display_name, platform, fingerprint, role,
            lan_enabled, lan_port, discovery_enabled, allow_remote_runs, created_at, updated_at
        ) VALUES (
            1, 'dev-win-home-1', 'Founder PC', 'windows', 'A4F1-9C20-7E8B-11D4',
            'home', 0, 48160, 0, 0, 6000, 6000
        )"""
    )
    db.execute(
        """INSERT INTO pairing_invites(
            id, invite_code_hash, scope, route_kind, label, created_at, expires_at,
            consumed_at, consumed_by_device_id, revoked_at, failed_attempts
        ) VALUES (
            'inv-1', 'sha-hash-1', 'workspace_read_write', 'lan', 'Studio Linux',
            6001, 6601, 6005, 'dev-linux-peer-1', NULL, 0
        )"""
    )
    db.execute(
        """INSERT INTO paired_computers(
            device_id, relation, display_name, platform, fingerprint, scope, route_kind,
            last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason
        ) VALUES (
            'dev-linux-peer-1', 'peer_client', 'Studio Linux', 'linux', 'E7C4-88A1-3F20-9B55',
            'workspace_read_write', 'lan', '192.168.1.50:51000', 'sha-token-1',
            'paired', 6005, 6010, NULL, ''
        )"""
    )
    db.execute(
        """INSERT INTO network_activity_log(
            id, event_kind, device_id, device_name, route_kind, remote_addr, outcome, detail, created_at
        ) VALUES (
            'net-1', 'unpaired_denied', 'dev-unpaired', 'Guest Laptop', 'lan',
            '192.168.1.99:54120', 'denied', 'Blocked unpaired machine.', 6012
        )"""
    )
    # B.17 Remote execution tables
    db.execute(
        """INSERT INTO remote_computer_accounts(
            computer_id, account_id, provider_id, name, state, default_model, models_json,
            account_fingerprint, supports_isolation, auto_eligible, synced_at
        ) VALUES (
            'dev-linux-peer-1', 'claude-studio-pro', 'claude', 'Claude · Studio Pro', 'ready',
            'sonnet', '["sonnet","opus"]', ?, 1, 1, 7000
        )""",
        ("sha256:" + "b" * 64,),
    )
    db.execute(
        """INSERT INTO remote_jobs(
            id, minion_id, minion_name_snapshot, thread_id, user_message_id, assistant_message_id,
            assigned_computer_id, assigned_computer_name, executor_device_id,
            requested_account_id, resolved_account_id, resolved_account_name,
            resolved_provider_id, resolved_model_id, prompt_text, status, connection_state,
            stop_requested, approval_id, approval_summary, approval_decision, approval_outcome,
            progress_stage, progress_text, partial_content, tool_events_json, error_text,
            usage_record_id, protected_knowledge_required, idempotency_key,
            created_at, started_at, updated_at, completed_at
        ) VALUES (
            'rjob-1', ?, 'Bramble', ?, 'msg', NULL,
            'dev-linux-peer-1', 'Studio Linux', 'dev-linux-peer-1',
            'claude-studio-pro', 'claude-studio-pro', 'Claude · Studio Pro',
            'claude', 'sonnet', 'Send Q4 pricing update', 'completed', 'reconciled',
            0, 'appr-1', 'Send Q4 pricing email', 'approve', 'approved_executed',
            'Completed', 'Verified on return', 'Done', '[]', NULL,
            'ur-1', 1, 'idem-rjob-1',
            7010, 7011, 7020, 7020
        )""",
        (bot, thread),
    )
    db.execute(
        """INSERT INTO remote_job_events(id, job_id, seq, event_kind, detail, created_at)
           VALUES ('rje-1', 'rjob-1', 1, 'reconciled_approved_executed', 'Verified on reconnect', 7020)"""
    )
    # B.18 Optional Tailscale & Cloudflare route configs table
    db.execute(
        """INSERT OR REPLACE INTO remote_route_configs(
            route_kind, enabled, endpoint_host, endpoint_port, access_policy_confirmed,
            tailnet_name, last_check_status, last_check_detail, last_checked_at, updated_at
        ) VALUES
            ('lan', 0, '', 48160, 0, '', 'off', '', NULL, 8000),
            ('tailscale', 0, 'studio-home.founder.ts.net', 48162, 0, 'founder.ts.net', 'ready', 'Tailscale ready', 8001, 8001),
            ('cloudflare', 0, 'mbots.studio.example.com', 48163, 1, '', 'ready', 'Cloudflare Access verified', 8002, 8002)"""
    )
    db.commit()
    return bot, second, thread


def cleanup_root(root: Path):
    for _ in range(5):
        try:
            shutil.rmtree(root)
            return
        except OSError:
            time.sleep(0.4)
    shutil.rmtree(root, ignore_errors=True)


def verify_schema23_to_24(b18_path: Path, cand_path: Path) -> dict:
    root = make_disposable_root("mbots-b19-23-24-")
    try:
        data = launch(b18_path, root, seed=True)
        backup = root / "backup-v23.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 23
            bot, second, thread = populate_schema23(db)
            db.backup(copy)
            assert check_version(copy) == 23
        before_files = workspace_file_hashes(root / "bots")

        # Upgrade 23 -> 24 directly under real packaged B.19 candidate.
        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 24
            verify_v24_schema_objects(new)
            counts = compare_tables_exact(old, new, 46)
            assert counts["minions"] == 50
            assert counts["remote_jobs"] == 1
            assert counts["paired_computers"] == 1
            assert counts["remote_route_configs"] == 3
            # Existing bots MUST default strictly to 'pinned' on upgrade
            non_pinned = new.execute(
                "SELECT COUNT(*) FROM minions WHERE computer_assignment_mode != 'pinned'"
            ).fetchone()[0]
            assert non_pinned == 0, f"Existing bots silently switched away from pinned: {non_pinned}"
            # Automatic workload distribution MUST stay OFF by default
            assert new.execute(
                "SELECT auto_distribute_enabled, max_concurrent_jobs FROM local_device_identity WHERE id=1"
            ).fetchone() == (0, 2)
            assert new.execute(
                "SELECT auto_eligible, max_concurrent_jobs FROM paired_computers WHERE device_id='dev-linux-peer-1'"
            ).fetchone() == (1, 2)

            # Persist B.19 Auto bot assignment, opt-in toggle, and workload_queue_items
            new.execute("PRAGMA foreign_keys = ON")
            new.execute(
                "UPDATE local_device_identity SET auto_distribute_enabled = 1, max_concurrent_jobs = 3 WHERE id = 1"
            )
            new.execute(
                "UPDATE minions SET computer_assignment_mode = 'auto', assigned_computer_id = NULL WHERE id = ?",
                (second,),
            )
            new.execute(
                """INSERT INTO workload_queue_items(
                    id, idempotency_key, minion_id, minion_name_snapshot, thread_id,
                    prompt_text, has_side_effect_risk, requires_browser, requires_connected_app_id,
                    requires_protected_knowledge, placement_mode, pinned_computer_id,
                    selected_computer_id, selected_computer_name, selected_account_id,
                    selected_provider_id, selected_model_id, remote_job_id, status,
                    decision_reason, excluded_candidates_json, single_executor_lease_id,
                    attempt_count, reassigned_from_computer_id, created_at, updated_at, completed_at
                ) VALUES (
                    'wl-upgrade-1', 'idem-wl-1', ?, 'Clover', ?,
                    'Send Q4 renewal invoice', 1, 0, NULL,
                    0, 'auto', NULL,
                    'dev-linux-peer-1', 'Studio Linux', 'claude-studio-pro',
                    'claude', 'sonnet', NULL, 'needs_review',
                    'Studio Linux went offline mid-action — will not repeat automatically.',
                    '[]', 'lease-1', 1, NULL, 9000, 9001, NULL
                )""",
                (second, thread),
            )
            new.commit()
        assert workspace_file_hashes(root / "bots") == before_files

        # Reopen packaged B.19 candidate and confirm persistence!
        launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert check_version(reopened) == 24
            assert reopened.execute(
                "SELECT auto_distribute_enabled, max_concurrent_jobs FROM local_device_identity WHERE id=1"
            ).fetchone() == (1, 3)
            assert reopened.execute(
                "SELECT computer_assignment_mode FROM minions WHERE id=?", (bot,)
            ).fetchone() == ("pinned",)
            assert reopened.execute(
                "SELECT computer_assignment_mode FROM minions WHERE id=?", (second,)
            ).fetchone() == ("auto",)
            assert reopened.execute(
                "SELECT status, has_side_effect_risk, attempt_count FROM workload_queue_items WHERE id='wl-upgrade-1'"
            ).fetchone() == ("needs_review", 1, 1)
        assert workspace_file_hashes(root / "bots") == before_files

        # Clean restore of untouched v23 backup and reopen with archived B.18.
        for suffix in ("", "-wal", "-shm"):
            Path(str(data) + suffix).unlink(missing_ok=True)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as dst:
            old.backup(dst)
        launch(b18_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert check_version(restored) == 23
            assert compare_tables_exact(old, restored, 46) == counts
        assert workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade": "23 to 24",
            "restored": 23,
            "workspace_files_verified": len(before_files),
            "preserved_tables": counts,
            "b19_workload_distribution_verified": True,
        }
    finally:
        cleanup_root(root)


def verify_schema8_to_24(b7_path: Path, cand_path: Path) -> dict:
    root = make_disposable_root("mbots-b19-8-24-")
    try:
        data = launch(b7_path, root, seed=True)
        backup = root / "backup-v8.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 8
            bot, thread = populate_schema8(db)
            db.backup(copy)
            assert check_version(copy) == 8
        before_files = workspace_file_hashes(root / "bots")

        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 24
            verify_v24_schema_objects(new)
            counts = compare_tables_exact(
                old,
                new,
                16,
                allowed_extra_settings={
                    ("default_provider_account_id", "sys-codex"),
                    ("backup_provider_account_id", "sys-claude"),
                },
            )
            assert new.execute(
                "SELECT provider_account_id, backup_provider_account_id, reasoning_effort, model_selection_mode, computer_assignment_mode, assigned_computer_id FROM minions WHERE id=?",
                (bot,),
            ).fetchone() == ("sys-codex", "sys-claude", None, "fixed", "pinned", None)
            assert new.execute(
                "SELECT cli_account_id FROM threads WHERE id=?",
                (thread,),
            ).fetchone() == ("sys-codex",)
            assert new.execute(
                "SELECT COUNT(*) FROM local_device_identity WHERE auto_distribute_enabled != 0"
            ).fetchone() == (0,)
        assert workspace_file_hashes(root / "bots") == before_files

        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert check_version(reopened) == 24
            verify_v24_schema_objects(reopened)
            assert (
                compare_tables_exact(
                    old,
                    reopened,
                    16,
                    allowed_extra_settings={
                        ("default_provider_account_id", "sys-codex"),
                        ("backup_provider_account_id", "sys-claude"),
                    },
                )
                == counts
            )
        assert workspace_file_hashes(root / "bots") == before_files

        for suffix in ("", "-wal", "-shm"):
            Path(str(data) + suffix).unlink(missing_ok=True)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as dst:
            old.backup(dst)
        launch(b7_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert check_version(restored) == 8
            assert compare_tables_exact(old, restored, 16) == counts
        assert workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade": "8 to 24",
            "restored": 8,
            "workspace_files_verified": len(before_files),
            "preserved_tables": counts,
            "real_b7_reopen_verified": True,
        }
    finally:
        cleanup_root(root)


def main(b7_arg: str, b18_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    b18_path = Path(b18_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, b18_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"
    assert len({b7_path, b18_path, cand_path}) == 3, "All three executables must be distinct paths"

    b7_sha = sha256_file(b7_path)
    b18_sha = sha256_file(b18_path)
    cand_sha = sha256_file(cand_path)
    assert len({b7_sha, b18_sha, cand_sha}) == 3, "All three executables must have distinct SHA-256 digests"
    assert b18_sha == EXPECTED_B18_SHA256, (
        f"Archived B.18 binary SHA-256 mismatch: got {b18_sha}, expected {EXPECTED_B18_SHA256}"
    )

    s23 = verify_schema23_to_24(b18_path, cand_path)
    s8 = verify_schema8_to_24(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "b18_sha256": b18_sha,
                "candidate_sha256": cand_sha,
                "verified_v24_indexes": list(EXPECTED_V24_INDEXES),
                "schema23_to_24": s23,
                "schema8_to_24": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/v2-b19/upgrade.py <b7-exe> <b18-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
