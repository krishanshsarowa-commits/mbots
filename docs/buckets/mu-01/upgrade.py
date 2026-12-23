"""Bucket MU.01 Packaged Upgrade, Continuity & Rollback Verifier.
Exercises real packaged Windows binaries with strictly isolated, disposable data:
1. B.20 RC (schema 24, mbots-b20-rc.exe) -> MU.01 candidate (schema 26, mbots.exe)
   -> persist M Muse thread/message/task/step across reopen -> clean backup restore &
   relaunch under real mbots-b20-rc.exe.
   Verifies all 47 prior v24 tables exact, all 55 v26 tables & 92 verified schema indexes
   (83 v24 + 4 B9 M.01 mobile + 5 MU.01 M Muse), ui_mode defaults strictly to 'full',
   mobile_gateway_config.enabled = 0, and workspace files byte-identical.
2. B7 (schema 8, mbots-b7.exe) -> MU.01 candidate (schema 26, mbots.exe)
   -> reopen -> clean backup restore & relaunch under real mbots-b7.exe.
   Verifies all 16 original B7 tables exact, all 55 v26 tables & 92 verified indexes,
   and workspace files byte-identical.
"""
import json
from pathlib import Path
import sqlite3
import sys
from contextlib import closing

import importlib.util  # noqa: E402

sys.dont_write_bytecode = True
_buckets_dir = Path(__file__).resolve().parent.parent

_b19_spec = importlib.util.spec_from_file_location(
    "b19_upgrade",
    _buckets_dir / "v2-b19" / "upgrade.py",
)
b19_upgrade = importlib.util.module_from_spec(_b19_spec)
_b19_spec.loader.exec_module(b19_upgrade)

sys.path.insert(0, str(_buckets_dir / "v2-b19"))
_b20_spec = importlib.util.spec_from_file_location(
    "b20_upgrade",
    _buckets_dir / "v2-b20" / "upgrade.py",
)
b20_upgrade = importlib.util.module_from_spec(_b20_spec)
_b20_spec.loader.exec_module(b20_upgrade)

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_B20_RC_SHA256 = "5411cdfa745157b0dfc138b7b96621ff64c21e6389e44049004237d9c8bf7eac"

V25_AND_V26_INDEXES = (
    # Schema 25 (B9 M.01 Mobile Companion Gateway)
    "idx_mobile_invites_expires",
    "idx_mobile_paired_status",
    "idx_mobile_activity_created",
    "idx_mobile_activity_phone",
    # Schema 26 (MU.01 M Muse Simple Mode & Orchestrator)
    "idx_muse_threads_updated",
    "idx_muse_messages_thread",
    "idx_muse_tasks_thread",
    "idx_muse_tasks_status",
    "idx_muse_task_steps_task",
)

EXPECTED_V26_INDEXES = tuple(b19_upgrade.EXPECTED_V24_INDEXES) + V25_AND_V26_INDEXES


def verify_v26_schema_objects(db: sqlite3.Connection):
    tables = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    assert len(tables) == 55, f"Expected 55 tables in schema 26, got {len(tables)}: {sorted(tables)}"
    for required in (
        "mobile_gateway_config",
        "mobile_pairing_invites",
        "paired_phones",
        "mobile_activity_log",
        "muse_threads",
        "muse_messages",
        "muse_tasks",
        "muse_task_steps",
    ):
        assert required in tables, f"Missing v25/v26 table: {required}"

    indexes = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    missing = [idx for idx in EXPECTED_V26_INDEXES if idx not in indexes]
    assert not missing, f"Missing expected v26 indexes: {missing}"

    # Verify opt-in defaults: ui_mode unset/full, mobile gateway disabled
    ui_mode_row = db.execute("SELECT value FROM settings WHERE key = 'ui_mode'").fetchone()
    assert ui_mode_row is None or ui_mode_row[0] == "full", f"Unexpected default ui_mode: {ui_mode_row}"
    mob_enabled = db.execute("SELECT enabled FROM mobile_gateway_config WHERE id = 1").fetchone()
    assert mob_enabled is not None and mob_enabled[0] == 0, f"Expected mobile_gateway_config.enabled=0, got {mob_enabled}"


def seed_muse_v26_rows(db: sqlite3.Connection):
    db.execute(
        """INSERT INTO muse_threads(id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at)
           VALUES ('mth-upg-1', 'Upgrade Continuity Check', 1, 0, 'Coordinated team smoothly.', 9901, 9900, 9901)"""
    )
    db.execute(
        """INSERT INTO muse_tasks(
            id, thread_id, message_id, title, goal_text, execution_mode, status,
            has_side_effect_risk, summary_text, proposal_kind, proposal_payload_json,
            proposal_status, created_at, updated_at, completed_at
        ) VALUES (
            'mtask-upg-1', 'mth-upg-1', 'mmsg-upg-1', 'Coordinated Bramble',
            'Review renewal pipeline', 'orchestrated', 'completed',
            0, 'Summary ready.', NULL, '{}', NULL, 9900, 9901, 9901
        )"""
    )
    db.execute(
        """INSERT INTO muse_task_steps(
            id, task_id, step_order, kind, title, detail, minion_id, minion_name,
            computer_name, status, started_at, completed_at
        ) VALUES (
            'mstep-upg-1', 'mtask-upg-1', 1, 'delegate', 'Delegated to Bramble',
            'Checked CRM pipeline.', NULL, 'Bramble', 'This computer', 'completed', 9900, 9901
        )"""
    )
    db.execute(
        """INSERT INTO muse_messages(
            id, thread_id, role, content, task_id, mode, status, provider_id, model_id,
            citations_json, created_at, completed_at
        ) VALUES (
            'mmsg-upg-1', 'mth-upg-1', 'assistant', 'Coordinated team smoothly.',
            'mtask-upg-1', 'orchestrated', 'completed', NULL, NULL, '[]', 9901, 9901
        )"""
    )
    db.commit()


def verify_schema24_to_26_and_rollback(b20_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu01-24-26-")
    try:
        data = b19_upgrade.launch(b20_path, root, seed=True)
        backup = root / "backup-v24.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 24
            b19_upgrade.verify_v24_schema_objects(db)
            b20_upgrade.populate_schema24_full(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 24
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Upgrade 24 -> 26 under MU.01 candidate
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 26
            verify_v26_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 47)
            assert counts["minions"] == 50
            assert counts["workload_queue_items"] == 1
            seed_muse_v26_rows(new)
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Reopen under MU.01 candidate and confirm M Muse rows persist cleanly
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 26
            verify_v26_schema_objects(reopened)
            assert reopened.execute("SELECT COUNT(*) FROM muse_threads").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_messages").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_tasks").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_task_steps").fetchone()[0] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Restore untouched v24 backup cleanly (remove WAL/SHM) and relaunch real B.20 RC
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(data) + suffix)
            if p.exists():
                p.unlink()
        with closing(sqlite3.connect(backup)) as src, closing(sqlite3.connect(data)) as dst:
            src.backup(dst)
        b19_upgrade.launch(b20_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert b19_upgrade.check_version(restored) == 24
            assert b19_upgrade.compare_tables_exact(old, restored, 47) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade_path": "24 (B.20 RC) -> 26 (MU.01) -> restored 24",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "muse_rows_persisted_across_reopen": True,
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def verify_schema8_to_26_and_rollback(b7_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu01-8-26-")
    try:
        data = b19_upgrade.launch(b7_path, root, seed=True)
        backup = root / "backup-v8.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 8
            b19_upgrade.populate_schema8(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 8
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Upgrade 8 -> 26 directly under MU.01 candidate
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 26
            verify_v26_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(
                old,
                new,
                16,
                allowed_extra_settings={
                    ("default_provider_account_id", "sys-codex"),
                    ("backup_provider_account_id", "sys-claude"),
                },
            )
            assert counts["minions"] == 50
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Reopen MU.01 candidate
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 26
            verify_v26_schema_objects(reopened)
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Restore untouched v8 backup cleanly and relaunch real B7
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(data) + suffix)
            if p.exists():
                p.unlink()
        with closing(sqlite3.connect(backup)) as src, closing(sqlite3.connect(data)) as dst:
            src.backup(dst)
        b19_upgrade.launch(b7_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert b19_upgrade.check_version(restored) == 8
            assert b19_upgrade.compare_tables_exact(old, restored, 16) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade_path": "8 (B7) -> 26 (MU.01) -> restored 8",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, b20_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    b20_path = Path(b20_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, b20_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    b20_sha = b19_upgrade.sha256_file(b20_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert b20_sha == EXPECTED_B20_RC_SHA256, f"B.20 RC SHA mismatch: {b20_sha}"

    s24 = verify_schema24_to_26_and_rollback(b20_path, cand_path)
    s8 = verify_schema8_to_26_and_rollback(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "b20_rc_sha256": b20_sha,
                "candidate_sha256": cand_sha,
                "verified_v26_tables_count": 55,
                "verified_v26_indexes_count": len(EXPECTED_V26_INDEXES),
                "schema24_to_26_and_rollback": s24,
                "schema8_to_26_and_rollback": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/mu-01/upgrade.py <b7-exe> <b20-rc-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
