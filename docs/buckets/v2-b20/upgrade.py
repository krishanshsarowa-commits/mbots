"""Bucket B.20 Release Acceptance Upgrade, Recovery & Continuity Verifier.
Exercises real packaged Windows binaries with strictly isolated, disposable data:
1. Direct B7 (schema 8, mbots-b7.exe) -> M Bots 2.0 RC (schema 24, candidate mbots.exe)
   -> reopen -> clean backup restore & relaunch under real mbots-b7.exe.
   Verifies all 16 original B7 tables exact, all 47 v24 tables & 83 verified schema indexes,
   all 50 existing bots default strictly to model_selection_mode='fixed' &
   computer_assignment_mode='pinned', remote routes & auto-distribute OFF, and 16 workspace
   files byte-identical across upgrade and rollback.
2. B.19 (schema 24, mbots-b19.exe) -> M Bots 2.0 RC (schema 24, candidate mbots.exe)
   continuity check across all 47 populated tables + reopen with zero drift.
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

# Reuse verified schema-24 index list and helpers from B.19 upgrade suite without duplicating logic.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "v2-b19"))
import upgrade as b19_upgrade  # noqa: E402

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_B19_SHA256 = "204e50d82a2c1c8f13e44d88569268a29e26226673dc9dd3a5b68d9760b3ae73"


def populate_schema24_full(db: sqlite3.Connection):
    """Populate all 47 schema-24 tables (46 B.18 tables + B.19 workload_queue_items)."""
    bot, second, thread = b19_upgrade.populate_schema23(db)
    db.execute(
        "UPDATE local_device_identity SET auto_distribute_enabled = 1, max_concurrent_jobs = 3 WHERE id = 1"
    )
    db.execute(
        "UPDATE minions SET computer_assignment_mode = 'auto', assigned_computer_id = NULL WHERE id = ?",
        (second,),
    )
    db.execute(
        """INSERT INTO workload_queue_items(
            id, idempotency_key, minion_id, minion_name_snapshot, thread_id,
            prompt_text, has_side_effect_risk, requires_browser, requires_connected_app_id,
            requires_protected_knowledge, placement_mode, pinned_computer_id,
            selected_computer_id, selected_computer_name, selected_account_id,
            selected_provider_id, selected_model_id, remote_job_id, status,
            decision_reason, excluded_candidates_json, single_executor_lease_id,
            attempt_count, reassigned_from_computer_id, created_at, updated_at, completed_at
        ) VALUES (
            'wl-b20-1', 'idem-b20-1', ?, 'Clover', ?,
            'Send approved Q4 renewal quote', 1, 0, NULL,
            0, 'auto', NULL,
            'dev-linux-peer-1', 'Studio Linux', 'claude-studio-pro',
            'claude', 'sonnet', NULL, 'needs_review',
            'Studio Linux went offline mid-action — will not repeat automatically.',
            '[]', 'lease-b20-1', 1, NULL, 9100, 9101, NULL
        )""",
        (second, thread),
    )
    db.commit()
    return bot, second, thread


def verify_b19_to_rc_continuity(b19_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-b20-24-24-")
    try:
        data = b19_upgrade.launch(b19_path, root, seed=True)
        backup = root / "backup-v24.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 24
            b19_upgrade.verify_v24_schema_objects(db)
            populate_schema24_full(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 24
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Open directly under 2.0 RC candidate twice -> exact zero-drift continuity across all 47 tables
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 24
            b19_upgrade.verify_v24_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 47)
            assert counts["minions"] == 50
            assert counts["workload_queue_items"] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 24
            assert b19_upgrade.compare_tables_exact(old, reopened, 47) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "continuity": "24 (B.19) to 24 (2.0 RC)",
            "workspace_files_verified": len(before_files),
            "preserved_tables_count": len(counts),
            "zero_drift_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, b19_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    b19_path = Path(b19_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, b19_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    b19_sha = b19_upgrade.sha256_file(b19_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert b19_sha == EXPECTED_B19_SHA256, f"B.19 SHA mismatch: {b19_sha}"

    s8 = b19_upgrade.verify_schema8_to_24(b7_path, cand_path)
    s24 = verify_b19_to_rc_continuity(b19_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "b19_sha256": b19_sha,
                "candidate_sha256": cand_sha,
                "verified_v24_indexes_count": len(b19_upgrade.EXPECTED_V24_INDEXES),
                "schema8_to_24_and_rollback": s8,
                "schema24_continuity": s24,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/v2-b20/upgrade.py <b7-exe> <b19-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
