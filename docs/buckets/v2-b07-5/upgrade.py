"""Exercise the actual packaged Linux B7 (schema 8), B.07 (schema 11), and B.07.5 candidate (schema 12)
executables with strictly isolated, disposable data:
1. 11 -> 12 -> restored 11: populate all 22 B.07 tables with non-crossing fixtures under real B.07,
   upgrade directly under packaged candidate, persist one validated reasoning_effort and reopen,
   then restore untouched backup cleanly (no stale WAL/SHM) and reopen with archived B.07.
2. 8 -> 12 -> restored 8: launch real B7 (9655da97), populate all 16 schema-8 tables, back up,
   upgrade directly under packaged candidate (8 -> 9 -> 10 -> 11 -> 12), reopen candidate,
   then restore untouched backup cleanly and relaunch real B7.
3. Enforce private mode-0700 fixture root outside /tmp, scrubbed allowlisted env, scrubbed PATH
   excluding real CLI executables, and clean process/temp cleanup.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
from contextlib import closing

EXPECTED_B07_SHA256 = "70fafa5fa9c61d5954f43c8bf6ac58406a3d5f2c43e25b654685d9b5a9201fb1"

SAFE_ENV_KEYS = (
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

EXPECTED_V12_INDEXES = (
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


def make_private_root(prefix: str) -> Path:
    """Create a mode-0700 disposable fixture root outside /tmp (for isolated Codex account rules)."""
    base = Path.home() / ".cache"
    base.mkdir(parents=True, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix=prefix, dir=str(base)))
    os.chmod(root, 0o700)
    resolved = root.resolve()
    assert not str(resolved).startswith("/tmp"), f"Fixture root must be outside /tmp: {resolved}"
    assert not root.is_symlink(), f"Fixture root must not be a symlink: {root}"
    mode = stat.S_IMODE(root.stat().st_mode)
    assert mode == 0o700, f"Fixture root must be 0700, got {oct(mode)}"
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
        "mock-bin",
        "cli/codex",
        "cli/claude",
        "cli/opencode",
        "cli/antigravity",
    ):
        d = root / folder
        d.mkdir(parents=True, exist_ok=True)
        os.chmod(d, 0o700)

    # Strictly allowlisted env; scrub PATH to exclude user-local/npm/nvm real CLI binaries.
    env = {k: os.environ[k] for k in SAFE_ENV_KEYS if k in os.environ}
    env["PATH"] = f"{root / 'mock-bin'}:/usr/bin:/bin"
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
    )
    if seed:
        env["MBOTS_DEV_SEED_MINIONS"] = "50"
    return env


def launch(binary: Path, root: Path, seed: bool = False) -> Path:
    ready = root / "ready.json"
    ready.unlink(missing_ok=True)
    env = isolated_env(root, ready, seed=seed)
    subprocess.run([str(binary)], env=env, check=True, timeout=60)
    payload = json.loads(ready.read_text(encoding="utf-8"))
    assert payload["startup_ms"] > 0, f"Invalid startup payload: {payload}"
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


def verify_v12_schema_objects(conn: sqlite3.Connection):
    tables = {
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
        assert req in tables, f"Missing table {req}"
    indexes = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        )
    }
    for idx in EXPECTED_V12_INDEXES:
        assert idx in indexes, f"Missing index {idx}; present={sorted(indexes)}"
    minion_cols = {r[1] for r in conn.execute('PRAGMA table_info("minions")')}
    assert "reasoning_effort" in minion_cols, "Missing minions.reasoning_effort column in schema 12"


def populate_schema11(db: sqlite3.Connection):
    """Populate all 22 B.07 tables with non-crossing fixed fixtures so opening candidate triggers zero incidental writes."""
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
        "UPDATE threads SET cli_provider='codex', cli_account_id='acct-work', cli_session_id='sess-v11-1' WHERE id=?",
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
    # Schedules stay disabled (enabled=0) so no background runs fire during migration checks.
    db.execute(
        "INSERT INTO automations(id,minion_id,name,prompt,workflow_id,enabled,created_at,updated_at) VALUES('s',?,'Daily sales','Summarize','w',0,1,1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,status,
           summary_markdown,started_at,completed_at) VALUES('r','s',?,'Sales','Daily sales','completed','Done',1,2)""",
        (bot,),
    )
    # Fixed historical timestamps well below budget limits (non-crossing!).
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
                "chat", 1, "completed", bot, "Bramble", thread, "sess-v11-1", None,
                300, 150, 0, 120, 0, "measured", 0.012, 0.002, None, "2026-12-v1",
                1797300000000, 1797300002000, 2000, 1797300002000,
            ),
            (
                "ur-2", "mbots", "local", "opencode", "sys-opencode", "OpenCode (System)", "opencode/big-pickle",
                "schedule_failover", 2, "completed", bot, "Bramble", thread, None, None,
                None, None, None, None, None, "unknown", None, None, 0.05, "2026-12-v1",
                1797300010000, 1797300012000, 2000, 1797300012000,
            ),
            (
                "ur-3", "imported", "local", "codex", "sys-codex", "Codex (System)", "gpt-5",
                "outside_cli", 1, "completed", None, None, None, "ext-sess-1", "sha256:dedup-v11-1",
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
    # Non-crossing active budget ($500 limit vs $0.012 spend) + disabled budget.
    db.executemany(
        """INSERT INTO usage_budgets
           (id, scope_kind, scope_id, source_mode, metric, period, limit_units, warning_percent, enabled, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        [
            ("bud-active", "workspace", "", "mbots", "estimated_usd", "month", 500_000_000, 80, 1, 1797300050000, 1797300050000),
            ("bud-disabled", "provider", "codex", "all", "tokens", "day", 1_000_000, 80, 0, 1797300051000, 1797300051000),
        ],
    )
    # Open marker (for disabled budget, won't be touched) + acknowledged marker (historical period).
    db.executemany(
        """INSERT INTO usage_budget_alerts
           (id, budget_id, period_key, triggered_at, acknowledged_at)
           VALUES (?,?,?,?,?)""",
        [
            ("bal-open-disabled", "bud-disabled", "day:2026-11-01", 1793500000000, None),
            ("bal-ack-hist", "bud-active", "month:2026-11", 1793500010000, 1793500020000),
        ],
    )
    db.commit()
    return bot, thread


def populate_schema8(db: sqlite3.Connection):
    """Populate all 16 schema-8 tables inside a database initialized by real B7."""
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


def verify_schema11_to_12(b07_path: Path, cand_path: Path) -> dict:
    root = make_private_root("mbots-b075-11-12-")
    try:
        data = launch(b07_path, root, seed=True)
        backup = root / "backup-v11.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 11
            bot, _thread = populate_schema11(db)
            db.backup(copy)
            assert check_version(copy) == 11
        before_files = workspace_file_hashes(root / "bots")

        # Upgrade 11 -> 12 directly under real packaged B.07.5 candidate.
        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 12
            verify_v12_schema_objects(new)
            counts = compare_tables_exact(old, new, 22)
            assert counts["minions"] == 50
            assert counts["provider_accounts"] == 5
            assert counts["usage_records"] == 3
            assert counts["provider_history_access"] == 2
            assert counts["provider_quota_snapshots"] == 2
            assert counts["usage_budgets"] == 2
            assert counts["usage_budget_alerts"] == 2
            non_null_efforts = new.execute(
                "SELECT COUNT(*) FROM minions WHERE reasoning_effort IS NOT NULL"
            ).fetchone()[0]
            assert non_null_efforts == 0, f"Expected all legacy reasoning_effort NULL, got {non_null_efforts}"
            budgets_before_edit = sorted(
                new.execute("SELECT * FROM usage_budgets ORDER BY id").fetchall()
            )
            alerts_before_edit = sorted(
                new.execute("SELECT * FROM usage_budget_alerts ORDER BY id").fetchall()
            )
            # Save one validated effort on the Codex-pinned minion, then reopen candidate.
            new.execute("UPDATE minions SET reasoning_effort = 'high' WHERE id = ?", (bot,))
            new.commit()
        assert workspace_file_hashes(root / "bots") == before_files

        launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert check_version(reopened) == 12
            assert reopened.execute(
                "SELECT reasoning_effort FROM minions WHERE id = ?", (bot,)
            ).fetchone() == ("high",)
            budgets_after = sorted(
                reopened.execute("SELECT * FROM usage_budgets ORDER BY id").fetchall()
            )
            alerts_after = sorted(
                reopened.execute("SELECT * FROM usage_budget_alerts ORDER BY id").fetchall()
            )
            assert budgets_after == budgets_before_edit, "Reopening candidate must leave budgets completely unchanged"
            assert alerts_after == alerts_before_edit, "Reopening candidate must leave warnings completely unchanged"
        assert workspace_file_hashes(root / "bots") == before_files

        # Restore untouched backup into a clean DB location (no stale WAL/SHM) and reopen with archived B.07.
        for suffix in ("", "-wal", "-shm"):
            Path(str(data) + suffix).unlink(missing_ok=True)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as dst:
            old.backup(dst)
        launch(b07_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert check_version(restored) == 11
            assert compare_tables_exact(old, restored, 22) == counts
        assert workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade": "11 to 12",
            "restored": 11,
            "workspace_files_verified": len(before_files),
            "preserved_tables": counts,
            "persisted_effort_verified": True,
        }
    finally:
        shutil.rmtree(root, ignore_errors=True)
        assert not root.exists(), f"Failed to clean temporary root {root}"


def verify_schema8_to_12(b7_path: Path, cand_path: Path) -> dict:
    root = make_private_root("mbots-b075-8-12-")
    try:
        data = launch(b7_path, root, seed=True)
        backup = root / "backup-v8.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert check_version(db) == 8
            bot, thread = populate_schema8(db)
            db.backup(copy)
            assert check_version(copy) == 8
        before_files = workspace_file_hashes(root / "bots")

        # Upgrade 8 -> 12 directly under real packaged B.07.5 candidate.
        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert check_version(new) == 12
            verify_v12_schema_objects(new)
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
                "SELECT provider_account_id, backup_provider_account_id, reasoning_effort FROM minions WHERE id=?",
                (bot,),
            ).fetchone() == ("sys-codex", "sys-claude", None)
            assert new.execute(
                "SELECT cli_account_id FROM threads WHERE id=?",
                (thread,),
            ).fetchone() == ("sys-codex",)
            non_null_efforts = new.execute(
                "SELECT COUNT(*) FROM minions WHERE reasoning_effort IS NOT NULL"
            ).fetchone()[0]
            assert non_null_efforts == 0
        assert workspace_file_hashes(root / "bots") == before_files

        # Reopen candidate and repeat FULL 16-table row + null-effort verification!
        launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert check_version(reopened) == 12
            verify_v12_schema_objects(reopened)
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
            assert reopened.execute(
                "SELECT COUNT(*) FROM minions WHERE reasoning_effort IS NOT NULL"
            ).fetchone()[0] == 0
        assert workspace_file_hashes(root / "bots") == before_files

        # Clean restore of untouched schema-8 backup (no stale WAL/SHM) and relaunch REAL B7 binary!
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
            "upgrade": "8 to 12",
            "restored": 8,
            "workspace_files_verified": len(before_files),
            "preserved_tables": counts,
            "real_b7_reopen_verified": True,
        }
    finally:
        shutil.rmtree(root, ignore_errors=True)
        assert not root.exists(), f"Failed to clean temporary root {root}"


def main(b7_arg: str, b07_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    b07_path = Path(b07_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, b07_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"
    assert len({b7_path, b07_path, cand_path}) == 3, "All three executables must be distinct paths"

    b7_sha = sha256_file(b7_path)
    b07_sha = sha256_file(b07_path)
    cand_sha = sha256_file(cand_path)
    assert len({b7_sha, b07_sha, cand_sha}) == 3, "All three executables must have distinct SHA-256 digests"
    assert b07_sha == EXPECTED_B07_SHA256, (
        f"Archived B.07 binary SHA-256 mismatch: got {b07_sha}, expected {EXPECTED_B07_SHA256}"
    )

    s11 = verify_schema11_to_12(b07_path, cand_path)
    s8 = verify_schema8_to_12(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "b07_sha256": b07_sha,
                "candidate_sha256": cand_sha,
                "verified_v12_indexes": list(EXPECTED_V12_INDEXES),
                "schema11_to_12": s11,
                "schema8_to_12": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python3 docs/buckets/v2-b07-5/upgrade.py <b7-binary> <b07-binary> <candidate-binary>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
