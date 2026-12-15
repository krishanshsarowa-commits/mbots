"""Exercise the actual packaged Linux B.06 and B.07 executables with disposable data:
1. Schema 10 -> 11 real packaged upgrade & clean restore back to B.06 (exact equality across all 20 tables including settings).
2. Schema 8 -> 11 real packaged upgrade & clean restore back to schema 8 (all 16 schema-8 tables preserved + Migration 9..11 schema verified).
"""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing

EXPECTED_B06_SHA256 = "30257eed045c7c077e61fa4f992b55936beab4aea438c4e0ef00690578d22e4f"

SAFE_ENV_KEYS = (
    "PATH",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "TMPDIR",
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

EXPECTED_V11_INDEXES = (
    # Migration 10 indexes
    "idx_usage_records_source_dedup",
    "idx_usage_records_started",
    "idx_usage_records_source_account",
    "idx_usage_records_session_overlap",
    "idx_provider_quota_account",
    # Migration 11 indexes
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
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def isolated_env(root: Path, ready: Path, seed: bool = False) -> dict:
    for folder in (
        "db",
        "bots",
        "data",
        "cache",
        "home",
        "config",
        "cli/codex",
        "cli/claude",
        "cli/opencode",
        "cli/antigravity",
    ):
        (root / folder).mkdir(parents=True, exist_ok=True)
    # Build a strictly scrubbed allowlist environment so zero ambient keys/tokens/CLI dirs leak in.
    env = {k: os.environ[k] for k in SAFE_ENV_KEYS if k in os.environ}
    env.update(
        MBOTS_DATA_DIR=str(root / "db"),
        MBOTS_MINIONS_ROOT=str(root / "bots"),
        MBOTS_PERF_OUT=str(ready),
        MBOTS_PERF_EXIT="1",
        HOME=str(root / "home"),
        XDG_CONFIG_HOME=str(root / "config"),
        XDG_DATA_HOME=str(root / "data"),
        XDG_CACHE_HOME=str(root / "cache"),
        CODEX_HOME=str(root / "cli" / "codex"),
        CLAUDE_CONFIG_DIR=str(root / "cli" / "claude"),
        OPENCODE_CONFIG_DIR=str(root / "cli" / "opencode"),
        ANTIGRAVITY_HOME=str(root / "cli" / "antigravity"),
    )
    if seed:
        env["MBOTS_DEV_SEED_MINIONS"] = "50"
    return env


def launch(binary: Path, root: Path, seed: bool = False) -> Path:
    ready = root / "ready.json"
    ready.unlink(missing_ok=True)
    env = isolated_env(root, ready, seed=seed)
    subprocess.run([str(binary)], env=env, check=True, timeout=45)
    assert json.loads(ready.read_text())["startup_ms"] > 0
    return root / "db" / "mbots.db"


def workspace_file_hashes(bots_root: Path) -> dict:
    hashes = {}
    for folder in sorted(bots_root.iterdir()):
        if not folder.is_dir():
            continue
        for name in ("AGENTS.md", "MEMORY.md", "RUN-LOG.md"):
            f = folder / name
            if f.is_file():
                hashes[f"{folder.name}/{name}"] = sha256_file(f)
        if len(hashes) >= 15:
            break
    assert hashes, "Expected representative bot workspace files"
    return hashes


def populate_schema10(db: sqlite3.Connection):
    db.execute("PRAGMA foreign_keys = ON")
    bot, second = [row[0] for row in db.execute("SELECT id FROM minions ORDER BY id LIMIT 2")]
    thread = db.execute("SELECT id FROM threads WHERE minion_id = ?", (bot,)).fetchone()[0]
    db.execute(
        """INSERT INTO provider_accounts
           (id, computer_id, provider_id, name, profile_kind, profile_slug, default_model, enabled, created_at, updated_at)
           VALUES ('acct-work', 'local', 'codex', 'Codex · Work', 'isolated', 'codex-work-1', 'gpt-5', 1, 1, 1)"""
    )
    db.executemany(
        "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
        [
            ("default_provider", "codex"),
            ("default_provider_account_id", "acct-work"),
            ("backup_provider", "opencode"),
            ("backup_provider_account_id", "sys-opencode"),
            ("theme", "dark"),
        ],
    )
    db.execute(
        """UPDATE minions SET provider_id='codex', provider_account_id='acct-work', model_id='gpt-5',
           backup_provider_id='opencode', backup_provider_account_id='sys-opencode' WHERE id=?""",
        (bot,),
    )
    db.execute(
        "UPDATE threads SET cli_provider='codex', cli_account_id='acct-work', cli_session_id='sess-v10-1' WHERE id=?",
        (thread,),
    )
    db.execute(
        "INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('msg',?,'user','Review sales',1)",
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
           tool_name,action_title,status,created_at) VALUES('a',?,?,'Sales','app','Gmail','draft','Draft','declined',1)""",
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
        "INSERT INTO automations(id,minion_id,name,prompt,workflow_id,enabled,created_at,updated_at) VALUES('s',?,'Daily sales','Summarize','w',0,1,1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,status,
           summary_markdown,started_at,completed_at) VALUES('r','s',?,'Sales','Daily sales','completed','Done',1,2)""",
        (bot,),
    )
    db.executemany(
        """INSERT INTO usage_records
           (id, source, computer_id, provider_id, account_id, account_name_snapshot, model_id,
            attempt_kind, attempt_number, status, minion_id, minion_name_snapshot, thread_id,
            external_session_id, dedup_key, uncached_input_tokens, cache_read_tokens, cache_write_tokens,
            output_tokens, reasoning_tokens, usage_coverage, estimated_cost_usd, estimated_cache_savings_usd,
            reported_cost_usd, pricing_version, started_at, completed_at, duration_ms, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            (
                "ur-1", "mbots", "local", "codex", "acct-work", "Codex · Work", "gpt-5",
                "chat", 1, "completed", bot, "Bramble", thread, "sess-v10-1", None,
                300, 150, 0, 120, 0, "measured", 0.012, 0.002, None, "2026-12-v1",
                1797300000000, 1797300002000, 2000, 1797300002000,
            ),
            (
                "ur-2", "mbots", "local", "opencode", "sys-opencode", "OpenCode (System)", "opencode/big",
                "schedule_failover", 2, "completed", bot, "Bramble", thread, None, None,
                None, None, None, None, None, "unknown", None, None, 0.05, "2026-12-v1",
                1797300010000, 1797300012000, 2000, 1797300012000,
            ),
            (
                "ur-3", "imported", "local", "codex", "sys-codex", "Codex (System)", "gpt-5",
                "outside_cli", 1, "completed", None, None, None, "ext-sess-1", "sha256:dedup-v10-1",
                500, 200, 0, 180, 0, "measured", 0.025, 0.003, None, "2026-12-v1",
                1797300020000, 1797300023000, 3000, 1797300023000,
            ),
        ],
    )
    db.executemany(
        """INSERT INTO provider_history_access
           (computer_id, account_id, provider_id, enabled, consent_granted_at, last_import_at,
            last_import_status, last_import_note, last_added_count, last_skipped_duplicate_count,
            last_skipped_overlap_count, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            ("local", "sys-codex", "codex", 1, 1797300000000, 1797300025000, "ok", "Imported 1", 1, 0, 0, 1797300025000),
            ("local", "sys-claude", "claude", 0, None, None, None, None, 0, 0, 0, 1797300000000),
        ],
    )
    db.executemany(
        """INSERT INTO provider_quota_snapshots
           (id, computer_id, provider_id, account_id, vendor_account_fingerprint, plan_label,
            window_label, used_percent, resets_at, status, note, captured_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        [
            (
                "qs-1", "local", "codex", "sys-codex", "sha256:" + "b" * 64, "Plus",
                "5-hour window", 35.0, 1797318000000, "available", None, 1797300026000,
            ),
            (
                "qs-2", "local", "codex", "sys-codex", "sha256:" + "b" * 64, "Plus",
                "Weekly limit", 60.0, 1797800000000, "available", None, 1797300026000,
            ),
        ],
    )
    db.commit()
    return bot, thread


def check_version(db: sqlite3.Connection) -> int:
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    return db.execute("PRAGMA user_version").fetchone()[0]


def compare_tables_exact(old: sqlite3.Connection, new: sqlite3.Connection, expected_table_count: int) -> dict:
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
        assert sorted(old_rows, key=repr) == sorted(new_rows, key=repr), (
            f"Table {table} drifted across migration: old={old_rows!r} new={new_rows!r}"
        )
        counts[table] = len(old_rows)
    return counts


def verify_v11_schema_objects(conn: sqlite3.Connection):
    tables_v11 = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    for req in (
        "provider_accounts",
        "usage_records",
        "provider_history_access",
        "provider_quota_snapshots",
        "usage_budgets",
        "usage_budget_alerts",
    ):
        assert req in tables_v11, f"Missing table {req}"
    indexes_v11 = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        )
    }
    for idx in EXPECTED_V11_INDEXES:
        assert idx in indexes_v11, f"Missing index {idx}; present={sorted(indexes_v11)}"


def create_populated_schema8_db(db_path: Path, bots_root: Path):
    db_path.parent.mkdir(parents=True, exist_ok=True)
    for slug in ("bramble-v8", "mochi-v8"):
        folder = bots_root / slug
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "AGENTS.md").write_text(f"# {slug}\nRole instructions.\n", encoding="utf-8")
        (folder / "MEMORY.md").write_text("# Memory\nKeep clean records.\n", encoding="utf-8")
        (folder / "RUN-LOG.md").write_text("# Run log\n", encoding="utf-8")

    with closing(sqlite3.connect(db_path)) as db:
        db.execute("PRAGMA foreign_keys = ON")
        db.executescript(
            """
            CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE roles (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL,
                instructions TEXT NOT NULL, tone TEXT NOT NULL, builtin INTEGER NOT NULL,
                sort INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE minions (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
                character_id TEXT NOT NULL, palette_id TEXT NOT NULL, folder TEXT NOT NULL UNIQUE,
                pinned_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
                provider_id TEXT, model_id TEXT, permission_level TEXT NOT NULL DEFAULT 'full',
                last_message_preview TEXT, last_message_at INTEGER,
                manager_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                backup_provider_id TEXT, backup_model_id TEXT
            );
            CREATE TABLE threads (
                id TEXT PRIMARY KEY, minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                title TEXT NOT NULL, is_main INTEGER NOT NULL DEFAULT 0,
                cli_provider TEXT, cli_session_id TEXT,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE messages (
                id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                role TEXT NOT NULL, content TEXT NOT NULL, thinking TEXT, tool_events_json TEXT,
                status TEXT NOT NULL DEFAULT 'completed', provider_id TEXT, model_id TEXT,
                error_text TEXT, created_at INTEGER NOT NULL, completed_at INTEGER
            );
            CREATE TABLE delegations (
                id TEXT PRIMARY KEY,
                parent_thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                parent_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                from_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                to_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                to_minion_name TEXT NOT NULL, to_role_name TEXT NOT NULL,
                to_character_id TEXT NOT NULL, to_palette_id TEXT NOT NULL,
                task TEXT NOT NULL, result TEXT NOT NULL DEFAULT '', thinking TEXT,
                status TEXT NOT NULL DEFAULT 'queued', provider_id TEXT, model_id TEXT,
                error_text TEXT, depth INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL, completed_at INTEGER
            );
            CREATE TABLE channels (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                last_message_preview TEXT, last_message_at INTEGER,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE channel_members (
                channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
                minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                added_at INTEGER NOT NULL, PRIMARY KEY (channel_id, minion_id)
            );
            CREATE TABLE channel_messages (
                id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
                sender_type TEXT NOT NULL, sender_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                sender_name TEXT NOT NULL, sender_role_name TEXT, sender_character_id TEXT,
                sender_palette_id TEXT, handoff_from_minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                handoff_from_name TEXT, content TEXT NOT NULL, thinking TEXT, tool_events_json TEXT,
                status TEXT NOT NULL DEFAULT 'completed', provider_id TEXT, model_id TEXT,
                error_text TEXT, created_at INTEGER NOT NULL, completed_at INTEGER
            );
            CREATE TABLE connected_apps (
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'custom', icon_key TEXT NOT NULL DEFAULT 'plug',
                status TEXT NOT NULL DEFAULT 'needs_auth', config_json TEXT NOT NULL DEFAULT '{}',
                tools_cache_json TEXT NOT NULL DEFAULT '[]', last_tested_at INTEGER, last_error TEXT,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE minion_app_permissions (
                minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                app_id TEXT NOT NULL REFERENCES connected_apps(id) ON DELETE CASCADE,
                access_mode TEXT NOT NULL DEFAULT 'read_only', updated_at INTEGER NOT NULL,
                PRIMARY KEY (minion_id, app_id)
            );
            CREATE TABLE action_approvals (
                id TEXT PRIMARY KEY,
                thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE,
                channel_id TEXT REFERENCES channels(id) ON DELETE CASCADE,
                message_id TEXT, minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                minion_name TEXT NOT NULL, minion_role_name TEXT NOT NULL DEFAULT 'Teammate',
                minion_character_id TEXT NOT NULL DEFAULT 'cobalt',
                minion_palette_id TEXT NOT NULL DEFAULT 'indigo',
                app_id TEXT REFERENCES connected_apps(id) ON DELETE SET NULL,
                app_name TEXT NOT NULL, app_icon_key TEXT NOT NULL DEFAULT 'plug',
                tool_name TEXT NOT NULL, action_title TEXT NOT NULL,
                risk_level TEXT NOT NULL DEFAULT 'write', summary_fields_json TEXT NOT NULL DEFAULT '[]',
                arguments_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending',
                decision_note TEXT, result_summary TEXT,
                created_at INTEGER NOT NULL, decided_at INTEGER, completed_at INTEGER
            );
            CREATE TABLE minion_browser_settings (
                minion_id TEXT PRIMARY KEY REFERENCES minions(id) ON DELETE CASCADE,
                access_mode TEXT NOT NULL DEFAULT 'off', headless INTEGER NOT NULL DEFAULT 0,
                start_url TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
            );
            CREATE TABLE browser_workflows (
                id TEXT PRIMARY KEY, minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                start_url TEXT NOT NULL DEFAULT '', steps_json TEXT NOT NULL DEFAULT '[]',
                last_run_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE automations (
                id TEXT PRIMARY KEY, minion_id TEXT NOT NULL REFERENCES minions(id) ON DELETE CASCADE,
                name TEXT NOT NULL, prompt TEXT NOT NULL,
                workflow_id TEXT REFERENCES browser_workflows(id) ON DELETE SET NULL,
                schedule_kind TEXT NOT NULL DEFAULT 'daily', schedule_time TEXT NOT NULL DEFAULT '08:00',
                schedule_days_json TEXT NOT NULL DEFAULT '[]', interval_hours INTEGER NOT NULL DEFAULT 4,
                enabled INTEGER NOT NULL DEFAULT 1, catch_up_missed INTEGER NOT NULL DEFAULT 1,
                delivery_mode TEXT NOT NULL DEFAULT 'briefing_and_chat',
                finish_check_json TEXT NOT NULL DEFAULT '{}',
                next_run_at INTEGER, last_run_at INTEGER, last_status TEXT,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
            );
            CREATE TABLE automation_runs (
                id TEXT PRIMARY KEY,
                automation_id TEXT REFERENCES automations(id) ON DELETE CASCADE,
                minion_id TEXT REFERENCES minions(id) ON DELETE SET NULL,
                minion_name TEXT NOT NULL, minion_role_name TEXT NOT NULL DEFAULT 'Teammate',
                minion_character_id TEXT NOT NULL DEFAULT 'cobalt',
                minion_palette_id TEXT NOT NULL DEFAULT 'indigo',
                automation_name TEXT NOT NULL, trigger_kind TEXT NOT NULL DEFAULT 'scheduled',
                status TEXT NOT NULL DEFAULT 'running', provider_id TEXT, model_id TEXT,
                used_backup_model INTEGER NOT NULL DEFAULT 0, backup_reason TEXT,
                finish_check_passed INTEGER, finish_check_summary TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0, summary_markdown TEXT NOT NULL DEFAULT '',
                thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
                message_id TEXT, error_text TEXT, acknowledged_at INTEGER,
                started_at INTEGER NOT NULL, completed_at INTEGER
            );
            PRAGMA user_version = 8;
            """
        )
        db.executemany(
            "INSERT INTO settings(key, value) VALUES (?, ?)",
            [("default_provider", "codex"), ("backup_provider", "claude"), ("theme", "dark")],
        )
        db.execute(
            "INSERT INTO roles VALUES ('sales','Sales','Sales','Sell','calm',1,1,1,1)"
        )
        db.executemany(
            """INSERT INTO minions
               (id,name,role_id,character_id,palette_id,folder,pinned_at,created_at,updated_at,
                provider_id,model_id,permission_level,backup_provider_id,backup_model_id)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            [
                ("m1", "Bramble", "sales", "bramble", "sky", "bramble-v8", 1, 1, 1, "codex", "gpt-5", "full", "claude", "claude-sonnet-4"),
                ("m2", "Mochi", "sales", "mochi", "mint", "mochi-v8", None, 1, 1, "claude", "claude-sonnet-4", "full", None, None),
            ],
        )
        db.executemany(
            "INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)",
            [
                ("t1", "m1", "Main chat", 1, "codex", "sess-v8-1", 1, 1),
                ("t2", "m2", "Main chat", 1, None, None, 1, 1),
            ],
        )
        db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('msg1','t1','user','Hi v8',1)")
        db.execute(
            """INSERT INTO delegations(id,parent_thread_id,parent_message_id,from_minion_id,to_minion_id,
               to_minion_name,to_role_name,to_character_id,to_palette_id,task,status,created_at)
               VALUES('d1','t1','msg1','m1','m2','Mochi','Sales','mochi','mint','Check','completed',1)"""
        )
        db.execute("INSERT INTO channels(id,name,created_at,updated_at) VALUES('c1','Team',1,1)")
        db.execute("INSERT INTO channel_members VALUES('c1','m1',1)")
        db.execute(
            "INSERT INTO channel_messages(id,channel_id,sender_type,sender_name,content,created_at) VALUES('cm1','c1','user','Owner','Hi',1)"
        )
        db.execute(
            "INSERT INTO connected_apps(id,kind,slug,name,status,created_at,updated_at) VALUES('app1','composio','gmail','Gmail','connected',1,1)"
        )
        db.execute("INSERT INTO minion_app_permissions VALUES('m1','app1','read_only',1)")
        db.execute(
            """INSERT INTO action_approvals(id,thread_id,minion_id,minion_name,app_id,app_name,
               tool_name,action_title,status,created_at) VALUES('ap1','t1','m1','Bramble','app1','Gmail','draft','Draft','declined',1)"""
        )
        db.execute("INSERT INTO minion_browser_settings VALUES('m1','off',0,'',1)")
        db.execute("INSERT INTO browser_workflows(id,minion_id,name,created_at,updated_at) VALUES('bw1','m1','Flow',1,1)")
        db.execute("INSERT INTO automations(id,minion_id,name,prompt,workflow_id,enabled,created_at,updated_at) VALUES('au1','m1','Daily','Check','bw1',0,1,1)")
        db.execute(
            """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,status,
               summary_markdown,started_at,completed_at) VALUES('ar1','au1','m1','Bramble','Daily','completed','Done',1,2)"""
        )
        db.commit()


def verify_schema8_to_11(curr_path: Path) -> dict:
    with tempfile.TemporaryDirectory(prefix="mbots-upgrade-8-11-") as directory:
        root = Path(directory)
        data = root / "db" / "mbots.db"
        backup = root / "backup-v8.db"
        create_populated_schema8_db(data, root / "bots")
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 8
            db.backup(copy)
            assert check_version(copy) == 8
        before_files = workspace_file_hashes(root / "bots")

        # Launch real packaged B.07 executable directly against populated schema-8 DB (8 -> 9 -> 10 -> 11).
        launch(curr_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 11
            verify_v11_schema_objects(new)
            v8_tables = [
                r[0]
                for r in old.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            ]
            assert len(v8_tables) == 16
            counts = {}
            for table in v8_tables:
                cols = ",".join('"' + r[1] + '"' for r in old.execute(f'PRAGMA table_info("{table}")'))
                select = f'SELECT {cols} FROM "{table}"'
                old_rows = old.execute(select).fetchall()
                new_rows = new.execute(select).fetchall()
                assert old_rows, f"Schema-8 table {table} must be populated"
                if table == "settings":
                    # Migration 9 explicitly backfills default_provider_account_id & backup_provider_account_id.
                    expected_settings = set(old_rows) | {
                        ("default_provider_account_id", "sys-codex"),
                        ("backup_provider_account_id", "sys-claude"),
                    }
                    assert set(new_rows) == expected_settings, (
                        f"Unexpected settings after 8->11 upgrade: {new_rows!r}"
                    )
                else:
                    assert sorted(old_rows, key=repr) == sorted(new_rows, key=repr), table
                counts[table] = len(old_rows)
            # Confirm Migration 9 backfilled provider_account_id and cli_account_id cleanly.
            assert new.execute("SELECT provider_account_id, backup_provider_account_id FROM minions WHERE id='m1'").fetchone() == (
                "sys-codex",
                "sys-claude",
            )
            assert new.execute("SELECT cli_account_id FROM threads WHERE id='t1'").fetchone() == ("sys-codex",)
        assert workspace_file_hashes(root / "bots") == before_files

        # Clean restore of schema-8 backup verifies clean rollback without stale WAL/SHM.
        for suffix in ("", "-wal", "-shm"):
            Path(str(data) + suffix).unlink(missing_ok=True)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as dst:
            old.backup(dst)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert check_version(restored) == 8
            assert compare_tables_exact(old, restored, 16) == counts
        assert workspace_file_hashes(root / "bots") == before_files
        return {"upgrade": "8 to 11", "restored": 8, "preserved_tables": counts}


def main(previous: str, current: str):
    prev_path = Path(previous).resolve()
    curr_path = Path(current).resolve()
    assert prev_path.is_file() and curr_path.is_file(), "Both executable paths must exist"
    assert prev_path != curr_path, "Baseline and candidate executables must be distinct"
    prev_sha = sha256_file(prev_path)
    curr_sha = sha256_file(curr_path)
    assert prev_sha == EXPECTED_B06_SHA256, (
        f"Archived B.06 binary SHA-256 mismatch: got {prev_sha}, expected {EXPECTED_B06_SHA256}"
    )

    with tempfile.TemporaryDirectory(prefix="mbots-upgrade-10-11-") as directory:
        root = Path(directory)
        data = launch(prev_path, root, seed=True)
        backup = root / "backup-v10.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 10
            populate_schema10(db)
            db.backup(copy)
            assert check_version(copy) == 10
        before_files = workspace_file_hashes(root / "bots")

        # Upgrade 10 -> 11 under packaged B.07.
        launch(curr_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 11
            counts = compare_tables_exact(old, new, 20)
            assert counts["minions"] == 50
            assert counts["provider_accounts"] == 5
            assert counts["usage_records"] == 3
            assert counts["provider_history_access"] == 2
            assert counts["provider_quota_snapshots"] == 2
            verify_v11_schema_objects(new)
            for req in ("usage_budgets", "usage_budget_alerts"):
                assert new.execute(f"SELECT COUNT(*) FROM {req}").fetchone()[0] == 0

            # Insert a synthetic budget + warning marker, then relaunch B.07 to prove persistence.
            new.execute("PRAGMA foreign_keys = ON")
            new.execute(
                """INSERT INTO usage_budgets
                   (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
                   VALUES ('bud-test-1', 'workspace', '', 'mbots', 'estimated_usd', 'month', 50000000, 80, 1, 1797300050000, 1797300050000)"""
            )
            new.execute(
                """INSERT INTO usage_budget_alerts
                   (id, budget_id, period_key, triggered_at, acknowledged_at)
                   VALUES ('bal-test-1', 'bud-test-1', 'month:2026-12', 1797300060000, NULL)"""
            )
            new.commit()

        launch(curr_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert check_version(reopened) == 11
            assert reopened.execute("SELECT COUNT(*) FROM usage_budgets WHERE id='bud-test-1'").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM usage_budget_alerts WHERE id='bal-test-1'").fetchone()[0] == 1
        assert workspace_file_hashes(root / "bots") == before_files

        # Clean restore of untouched schema-10 backup into a fresh DB destination (no stale WAL/SHM) and relaunch B.06.
        for suffix in ("", "-wal", "-shm"):
            Path(str(data) + suffix).unlink(missing_ok=True)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as dst:
            old.backup(dst)
        launch(prev_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert check_version(restored) == 10
            assert compare_tables_exact(old, restored, 20) == counts
        assert workspace_file_hashes(root / "bots") == before_files

        schema8_summary = verify_schema8_to_11(curr_path)

        print(
            json.dumps(
                {
                    "upgrade": "10 to 11",
                    "restored": 10,
                    "b06_sha256": prev_sha,
                    "b07_sha256": curr_sha,
                    "workspace_files_verified": len(before_files),
                    "verified_v11_indexes": list(EXPECTED_V11_INDEXES),
                    "preserved_tables": counts,
                    "schema8_to_11": schema8_summary,
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 docs/buckets/v2-b07/upgrade.py <b06-binary> <b07-binary>")
    main(sys.argv[1], sys.argv[2])
