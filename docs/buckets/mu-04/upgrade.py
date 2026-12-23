"""Bucket MU.04 Packaged Upgrade, Continuity & Rollback Verifier.
Exercises real packaged Windows binaries with strictly isolated, disposable data:
1. MU.03 (schema 27, mbots-mu03.exe) -> MU.04 candidate (schema 28, mbots.exe)
   -> persist Telegram/WhatsApp session, approval & security log rows across reopen
   -> clean backup restore & relaunch under real mbots-mu03.exe.
   Verifies all 59 prior v27 tables exact, all 63 v28 tables & 102 verified schema indexes
   (97 v27 + 5 MU.04 messenger indexes), both Telegram & WhatsApp seeded with enabled = 0
   and empty allowlist by default, and workspace files byte-identical.
2. B7 (schema 8, mbots-b7.exe) -> MU.04 candidate (schema 28, mbots.exe)
   -> reopen -> clean backup restore & relaunch under real mbots-b7.exe.
   Verifies all 16 original B7 tables exact, all 63 v28 tables & 102 verified indexes,
   and workspace files byte-identical.
"""
import importlib.util
import json
from pathlib import Path
import sqlite3
import sys
from contextlib import closing

sys.dont_write_bytecode = True
_buckets_dir = Path(__file__).resolve().parent.parent

_b19_spec = importlib.util.spec_from_file_location(
    "b19_upgrade",
    _buckets_dir / "v2-b19" / "upgrade.py",
)
b19_upgrade = importlib.util.module_from_spec(_b19_spec)
_b19_spec.loader.exec_module(b19_upgrade)

sys.path.insert(0, str(_buckets_dir / "v2-b19"))
_mu02_spec = importlib.util.spec_from_file_location(
    "mu02_upgrade",
    _buckets_dir / "mu-02" / "upgrade.py",
)
mu02_upgrade = importlib.util.module_from_spec(_mu02_spec)
_mu02_spec.loader.exec_module(mu02_upgrade)

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_MU03_SHA256 = "a7a4bf985904fb7d18793a8ab8fd4f27d7d0ca4c5eeccbc524701a92dac0d4d5"

V28_NEW_INDEXES = (
    "idx_muse_messenger_sessions_plat",
    "idx_muse_messenger_approvals_status",
    "idx_muse_messenger_approvals_target",
    "idx_muse_messenger_log_created",
    "idx_muse_messenger_log_plat",
)

EXPECTED_V28_INDEXES = tuple(mu02_upgrade.EXPECTED_V27_INDEXES) + V28_NEW_INDEXES


def verify_v28_schema_objects(db: sqlite3.Connection):
    tables = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    assert len(tables) == 63, f"Expected 63 tables in schema 28, got {len(tables)}"
    for required in (
        "muse_messengers",
        "muse_messenger_sessions",
        "muse_messenger_approvals",
        "muse_messenger_log",
    ):
        assert required in tables, f"Missing v28 table: {required}"

    indexes = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    missing = [idx for idx in EXPECTED_V28_INDEXES if idx not in indexes]
    assert not missing, f"Missing expected v28 indexes: {missing}"

    rows = db.execute(
        "SELECT platform, enabled, allowlisted_sender_id FROM muse_messengers ORDER BY platform"
    ).fetchall()
    assert rows == [("telegram", 0, ""), ("whatsapp", 0, "")], (
        f"Expected Telegram and WhatsApp seeded OFF and unpaired by default, got {rows}"
    )

    ui_mode_row = db.execute("SELECT value FROM settings WHERE key = 'ui_mode'").fetchone()
    assert ui_mode_row is None or ui_mode_row[0] == "full", f"Unexpected default ui_mode: {ui_mode_row}"
    enabled_hbs = db.execute("SELECT COUNT(*) FROM muse_heartbeats WHERE enabled = 1").fetchone()[0]
    assert enabled_hbs == 0, f"Expected 0 enabled heartbeats by default on upgrade, got {enabled_hbs}"


def seed_mu04_v28_rows(db: sqlite3.Connection):
    db.execute(
        """INSERT INTO muse_messenger_sessions
           (id, platform, sender_id, sender_name, muse_thread_id, paired_at, last_message_at, revoked_at)
           VALUES ('msess-upg-1', 'telegram', 'owner-1001', 'Owner', 'mth-upg-1', 9980, 9981, NULL)"""
    )
    db.execute(
        """INSERT INTO muse_messenger_approvals
           (id, platform, target_kind, target_id, risk_tier, code_hash, code_hint, summary, status, expires_at, created_at, resolved_at)
           VALUES ('mappr-upg-1', 'telegram', 'action_approval', 'act-upg-1', 'high_risk', NULL, '', 'Pay vendor invoice $2,400', 'blocked_desktop_only', 9999999999999, 9980, NULL)"""
    )
    db.execute(
        """INSERT INTO muse_messenger_log
           (id, platform, direction, sender_id, outcome, detail, created_at)
           VALUES ('mmlog-upg-1', 'telegram', 'inbound', 'stranger-999', 'denied_unpaired', 'Blocked message from non-allowlisted sender.', 9980)"""
    )
    db.commit()


def verify_schema27_to_28_and_rollback(mu03_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu04-27-28-")
    try:
        data = b19_upgrade.launch(mu03_path, root, seed=True)
        backup = root / "backup-v27.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 27
            mu02_upgrade.verify_v27_schema_objects(db)
            mu02_upgrade.b20_upgrade.populate_schema24_full(db)
            mu02_upgrade.seed_v25_mobile_rows(db)
            mu02_upgrade.mu01_upgrade.seed_muse_v26_rows(db)
            mu02_upgrade.seed_mu02_v27_rows(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 27
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Upgrade 27 -> 28 under MU.04 candidate
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 28
            verify_v28_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 59)
            assert counts["minions"] == 50
            assert counts["muse_threads"] == 1
            assert counts["muse_spaces"] == 1
            assert counts["muse_heartbeats"] == 1
            seed_mu04_v28_rows(new)
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Reopen under MU.04 candidate and confirm messenger tables persist cleanly
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 28
            verify_v28_schema_objects(reopened)
            assert reopened.execute("SELECT COUNT(*) FROM muse_messengers").fetchone()[0] == 2
            assert reopened.execute("SELECT COUNT(*) FROM muse_messenger_sessions").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_messenger_approvals").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_messenger_log").fetchone()[0] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Clean restore untouched v27 backup and relaunch real MU.03
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(data) + suffix)
            if p.exists():
                p.unlink()
        with closing(sqlite3.connect(backup)) as src, closing(sqlite3.connect(data)) as dst:
            src.backup(dst)
        b19_upgrade.launch(mu03_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert b19_upgrade.check_version(restored) == 27
            assert b19_upgrade.compare_tables_exact(old, restored, 59) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade_path": "27 (MU.03) -> 28 (MU.04) -> restored 27",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "messengers_default_off_verified": True,
            "messenger_rows_persisted_across_reopen": True,
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def verify_schema8_to_28_and_rollback(b7_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu04-8-28-")
    try:
        data = b19_upgrade.launch(b7_path, root, seed=True)
        backup = root / "backup-v8.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 8
            b19_upgrade.populate_schema8(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 8
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 28
            verify_v28_schema_objects(new)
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

        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 28
            verify_v28_schema_objects(reopened)
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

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
            "upgrade_path": "8 (B7) -> 28 (MU.04) -> restored 8",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, mu03_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    mu03_path = Path(mu03_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, mu03_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    mu03_sha = b19_upgrade.sha256_file(mu03_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert mu03_sha == EXPECTED_MU03_SHA256, f"MU.03 SHA mismatch: {mu03_sha}"

    s27 = verify_schema27_to_28_and_rollback(mu03_path, cand_path)
    s8 = verify_schema8_to_28_and_rollback(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "mu03_sha256": mu03_sha,
                "candidate_sha256": cand_sha,
                "verified_v28_tables_count": 63,
                "verified_v28_indexes_count": len(EXPECTED_V28_INDEXES),
                "schema27_to_28_and_rollback": s27,
                "schema8_to_28_and_rollback": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/mu-04/upgrade.py <b7-exe> <mu03-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
