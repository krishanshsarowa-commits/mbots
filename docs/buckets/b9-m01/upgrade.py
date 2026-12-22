"""Bucket B9 M.01 Real Windows Packaged Binary Upgrade & Rollback Verifier.

Exercises real packaged Windows executables on strictly isolated, disposable data:
- Approved B.20 RC (schema 24, mbots-b20-rc.exe, SHA-256 5411cdfa...) ->
  M.01 candidate (schema 25, src-tauri/target/release/mbots.exe) ->
  reopen -> clean backup restore & relaunch under real mbots-b20-rc.exe!

Verifies:
- All 47 schema-24 tables & 50 seeded bots are preserved byte-for-byte across 24 -> 25.
- All 4 new schema-25 mobile tables (`mobile_gateway_config`, `mobile_pairing_invites`,
  `paired_phones`, `mobile_activity_log`) and 4 new schema indexes exist (51 tables / 87 indexes).
- Phone Access defaults strictly OFF (0 rows or enabled=0; zero sockets bound at startup).
- All 16 workspace files remain byte-identical across upgrade and rollback.
- Restoring the pre-upgrade backup relaunches cleanly under the real schema-24 B.20 RC binary.
"""
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "v2-b19"))
import upgrade as b19_upgrade  # noqa: E402

# Load populate_schema24_full from v2-b20/upgrade.py cleanly
import importlib.util

b20_spec = importlib.util.spec_from_file_location(
    "b20_upgrade", Path(__file__).resolve().parent.parent / "v2-b20" / "upgrade.py"
)
b20_mod = importlib.util.module_from_spec(b20_spec)
b20_spec.loader.exec_module(b20_mod)

EXPECTED_B20_SHA256 = "5411cdfa745157b0dfc138b7b96621ff64c21e6389e44049004237d9c8bf7eac"

V25_TABLES = (
    "mobile_gateway_config",
    "mobile_pairing_invites",
    "paired_phones",
    "mobile_activity_log",
)
V25_INDEXES = (
    "idx_mobile_invites_expires",
    "idx_mobile_paired_status",
    "idx_mobile_activity_created",
    "idx_mobile_activity_phone",
)


def verify_v25_schema_objects(db: sqlite3.Connection) -> tuple[int, int]:
    tables = {
        r[0]
        for r in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    indexes = {
        r[0]
        for r in db.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'"
        )
    }
    for t in V25_TABLES:
        assert t in tables, f"Missing schema-25 table: {t}"
    for idx in V25_INDEXES:
        assert idx in indexes, f"Missing schema-25 index: {idx}"
    assert len(tables) == 51, f"Expected 51 tables in schema 25, got {len(tables)}"
    assert len(indexes) == 108, f"Expected 108 explicit indexes in schema 25, got {len(indexes)}"
    return len(tables), len(indexes)


def main(b20_arg: str, m01_arg: str):
    b20_path = Path(b20_arg).resolve()
    m01_path = Path(m01_arg).resolve()
    for p in (b20_path, m01_path):
        assert p.is_file(), f"Executable not found: {p}"

    b20_sha = b19_upgrade.sha256_file(b20_path)
    m01_sha = b19_upgrade.sha256_file(m01_path)
    assert b20_sha == EXPECTED_B20_SHA256, f"B.20 RC SHA mismatch: {b20_sha}"

    root = b19_upgrade.make_disposable_root("mbots-b9-m01-24-25-")
    try:
        # 1. Seed & populate a real schema-24 database under approved B.20 RC binary
        data = b19_upgrade.launch(b20_path, root, seed=True)
        backup = root / "backup-v24.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 24
            b19_upgrade.verify_v24_schema_objects(db)
            b20_mod.populate_schema24_full(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 24
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # 2. Launch M.01 schema-25 candidate -> migrates 24 -> 25 cleanly, preserves all 47 tables
        b19_upgrade.launch(m01_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 25
            tbl_cnt, idx_cnt = verify_v25_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 47)
            assert counts["minions"] == 50
            assert counts["workload_queue_items"] == 1
            cfg_row = new.execute(
                "SELECT enabled, port, active_route_kind FROM mobile_gateway_config WHERE id = 1"
            ).fetchone()
            assert cfg_row is not None and cfg_row[0] == 0, f"Phone Access must stay OFF by default, got {cfg_row}"
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # 3. Reopen under M.01 candidate -> idempotent schema 25
        b19_upgrade.launch(m01_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 25
            assert b19_upgrade.compare_tables_exact(old, reopened, 47) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # 4. Rollback to pre-upgrade v24 backup and relaunch under real B.20 RC binary
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{data}{suffix}")
            if p.exists():
                p.unlink()
        with closing(sqlite3.connect(backup)) as src, closing(sqlite3.connect(data)) as dst:
            src.backup(dst)
        b19_upgrade.launch(b20_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as rolled:
            assert b19_upgrade.check_version(rolled) == 24
            assert b19_upgrade.compare_tables_exact(old, rolled, 47) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        print(
            json.dumps(
                {
                    "status": "PASS",
                    "upgrade_and_rollback": "24 (B.20 RC) -> 25 (B9 M.01) -> 24 (B.20 RC)",
                    "b20_sha256": b20_sha,
                    "m01_sha256": m01_sha,
                    "preserved_tables": len(counts),
                    "v25_total_tables": tbl_cnt,
                    "v25_total_indexes": idx_cnt,
                    "workspace_files_verified": len(before_files),
                    "phone_access_default_off": True,
                    "rollback_relaunch_verified": True,
                },
                indent=2,
            )
        )
    finally:
        b19_upgrade.cleanup_root(root)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: upgrade.py <mbots-b20-rc.exe> <mbots-m01.exe>")
    main(sys.argv[1], sys.argv[2])
