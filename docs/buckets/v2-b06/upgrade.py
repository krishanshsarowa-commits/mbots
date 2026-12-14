"""Exercise the actual packaged Linux B.05 and B.06 executables with disposable data (schema 9 -> 10)."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing


def launch(binary, root, seed=False):
    for folder in ("db", "bots", "data", "cache", "home", "config"):
        (root / folder).mkdir(exist_ok=True)
    ready = root / "ready.json"
    ready.unlink(missing_ok=True)
    env = dict(
        os.environ,
        MBOTS_DATA_DIR=str(root / "db"),
        MBOTS_MINIONS_ROOT=str(root / "bots"),
        MBOTS_PERF_OUT=str(ready),
        MBOTS_PERF_EXIT="1",
        HOME=str(root / "home"),
        XDG_CONFIG_HOME=str(root / "config"),
        XDG_DATA_HOME=str(root / "data"),
        XDG_CACHE_HOME=str(root / "cache"),
    )
    env.pop("MBOTS_DEV_SEED_MINIONS", None)
    if seed:
        env["MBOTS_DEV_SEED_MINIONS"] = "50"
    subprocess.run([str(binary)], env=env, check=True, timeout=45)
    assert json.loads(ready.read_text())["startup_ms"] > 0
    return root / "db" / "mbots.db"


def populate(db):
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
        "UPDATE threads SET cli_provider='codex', cli_account_id='acct-work', cli_session_id='sess-v9-1' WHERE id=?",
        (thread,),
    )
    db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('msg',?,'user','Review sales',1)", (thread,))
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
    db.execute("INSERT INTO minion_app_permissions(minion_id,app_id,access_mode,updated_at) VALUES(?,'app','read_only',1)", (bot,))
    db.execute(
        """INSERT INTO action_approvals(id,thread_id,minion_id,minion_name,app_id,app_name,
           tool_name,action_title,status,created_at) VALUES('a',?,?,'Sales','app','Gmail','draft','Draft','declined',1)""",
        (thread, bot),
    )
    db.execute("INSERT INTO minion_browser_settings(minion_id,access_mode,updated_at) VALUES(?,'off',1)", (bot,))
    db.execute("INSERT INTO browser_workflows(id,minion_id,name,created_at,updated_at) VALUES('w',?,'Sales',1,1)", (bot,))
    db.execute(
        "INSERT INTO automations(id,minion_id,name,prompt,workflow_id,enabled,created_at,updated_at) VALUES('s',?,'Daily sales','Summarize','w',0,1,1)",
        (bot,),
    )
    db.execute(
        """INSERT INTO automation_runs(id,automation_id,minion_id,minion_name,automation_name,status,
           summary_markdown,started_at,completed_at) VALUES('r','s',?,'Sales','Daily sales','completed','Done',1,2)""",
        (bot,),
    )
    db.commit()
    return bot, thread


def version(db):
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    return db.execute("PRAGMA user_version").fetchone()[0]


def compare(old, new):
    tables = [
        r[0]
        for r in old.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    ]
    counts = {}
    for table in tables:
        cols = ",".join('"' + r[1] + '"' for r in old.execute(f'PRAGMA table_info("{table}")'))
        select = f'SELECT {cols} FROM "{table}"'
        rows = old.execute(select).fetchall()
        assert rows, table
        if table == "settings":
            assert set(rows).issubset(new.execute(select).fetchall())
        else:
            assert sorted(rows, key=repr) == sorted(new.execute(select).fetchall(), key=repr), table
        counts[table] = len(rows)
    assert counts["minions"] == 50
    assert counts["provider_accounts"] == 5
    return counts


def main(previous, current):
    with tempfile.TemporaryDirectory(prefix="mbots-upgrade-9-10-") as directory:
        root = Path(directory)
        data = launch(previous, root, seed=True)
        backup = root / "backup.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert version(db) == 9
            populate(db)
            db.backup(copy)
            assert version(copy) == 9
        launch(current, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert version(new) == 10
            counts = compare(old, new)
            new_tables = {
                r[0]
                for r in new.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            }
            for required in ("usage_records", "provider_history_access", "provider_quota_snapshots"):
                assert required in new_tables, required
            assert new.execute("SELECT COUNT(*) FROM usage_records").fetchone()[0] == 0
            assert new.execute("SELECT COUNT(*) FROM provider_history_access").fetchone()[0] == 0
            old.backup(new)
        launch(previous, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert version(restored) == 9
            assert compare(old, restored) == counts
        print(json.dumps(dict(upgrade="9 to 10", restored=9, preserved=counts), indent=2))


if __name__ == "__main__":
    main(*[Path(p).resolve(strict=True) for p in sys.argv[1:]])
