"""Bucket MU.02 Packaged Upgrade, Continuity & Rollback Verifier.
Exercises real packaged Windows binaries with strictly isolated, disposable data:
1. MU.01 (schema 26, mbots-mu01.exe) -> MU.02 candidate (schema 27, mbots.exe)
   -> persist Space + Widget + Heartbeat + Run across reopen -> clean backup restore &
   relaunch under real mbots-mu01.exe.
   Verifies all 55 prior v26 tables exact, all 59 v27 tables & 97 verified schema indexes
   (92 v26 + 5 MU.02 Spaces/Heartbeats indexes), ui_mode defaults strictly to 'full',
   zero heartbeats enabled by default, and workspace files byte-identical.
2. B7 (schema 8, mbots-b7.exe) -> MU.02 candidate (schema 27, mbots.exe)
   -> reopen -> clean backup restore & relaunch under real mbots-b7.exe.
   Verifies all 16 original B7 tables exact, all 59 v27 tables & 97 verified indexes,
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
_b20_spec = importlib.util.spec_from_file_location(
    "b20_upgrade",
    _buckets_dir / "v2-b20" / "upgrade.py",
)
b20_upgrade = importlib.util.module_from_spec(_b20_spec)
_b20_spec.loader.exec_module(b20_upgrade)

_mu01_spec = importlib.util.spec_from_file_location(
    "mu01_upgrade",
    _buckets_dir / "mu-01" / "upgrade.py",
)
mu01_upgrade = importlib.util.module_from_spec(_mu01_spec)
_mu01_spec.loader.exec_module(mu01_upgrade)

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_MU01_SHA256 = "12cff2d873c7a99017603b345f78a443df6aae97ad4ea95dd4ea59ab1a56faa0"

V27_NEW_INDEXES = (
    "idx_muse_spaces_pinned_order",
    "idx_muse_space_widgets_space",
    "idx_muse_heartbeats_enabled_next",
    "idx_muse_heartbeat_runs_unread",
    "idx_muse_heartbeat_runs_hb",
)

EXPECTED_V27_INDEXES = tuple(mu01_upgrade.EXPECTED_V26_INDEXES) + V27_NEW_INDEXES


def verify_v27_schema_objects(db: sqlite3.Connection):
    tables = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    assert len(tables) == 59, f"Expected 59 tables in schema 27, got {len(tables)}"
    for required in (
        "muse_spaces",
        "muse_space_widgets",
        "muse_heartbeats",
        "muse_heartbeat_runs",
    ):
        assert required in tables, f"Missing v27 table: {required}"

    indexes = {
        row[0]
        for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }
    missing = [idx for idx in EXPECTED_V27_INDEXES if idx not in indexes]
    assert not missing, f"Missing expected v27 indexes: {missing}"

    ui_mode_row = db.execute("SELECT value FROM settings WHERE key = 'ui_mode'").fetchone()
    assert ui_mode_row is None or ui_mode_row[0] == "full", f"Unexpected default ui_mode: {ui_mode_row}"
    enabled_hbs = db.execute("SELECT COUNT(*) FROM muse_heartbeats WHERE enabled = 1").fetchone()[0]
    assert enabled_hbs == 0, f"Expected 0 enabled heartbeats by default on upgrade, got {enabled_hbs}"


def seed_v25_mobile_rows(db: sqlite3.Connection):
    db.execute(
        """INSERT OR REPLACE INTO mobile_gateway_config(id, enabled, port, active_route_kind, relay_url, updated_at)
           VALUES (1, 0, 48164, 'lan', '', 9800)"""
    )
    db.execute(
        """INSERT INTO mobile_pairing_invites(id, code_hash, code_hint, route_kind, scope, label, created_at, expires_at, consumed_at, consumed_by_phone_id, revoked_at, failed_attempts)
           VALUES ('minv-upg-1', 'hash-upg-1', '4816', 'lan', 'full_control', 'Owner Phone', 9800, 9999999999999, NULL, NULL, NULL, 0)"""
    )
    db.execute(
        """INSERT INTO paired_phones(phone_id, display_name, platform, os_version, app_version, device_fingerprint, scope, last_route_kind, last_endpoint, auth_token_hash, status, paired_at, last_seen_at, revoked_at, revoked_reason)
           VALUES ('phone-upg-1', 'Owner Pixel', 'android', '15', '1.0.0', 'A1B2-C3D4', 'full_control', 'lan', '192.168.1.42', 'tokhash-1', 'paired', 9800, 9801, NULL, '')"""
    )
    db.execute(
        """INSERT INTO mobile_activity_log(id, event_kind, phone_id, phone_name, route_kind, remote_addr, outcome, detail, created_at)
           VALUES ('mlog-upg-1', 'paired', 'phone-upg-1', 'Owner Pixel', 'lan', '192.168.1.42', 'allowed', 'Paired over LAN', 9800)"""
    )
    db.commit()


def seed_mu02_v27_rows(db: sqlite3.Connection):
    db.execute(
        """INSERT INTO muse_spaces(id, title, description, icon_key, template_kind, pinned, sort_order, created_at, updated_at)
           VALUES ('mspace-upg-1', 'Sales & Approvals Tracker', 'Live open deals and pending approvals.', 'briefcase', 'pipeline', 1, 1, 9950, 9950)"""
    )
    db.execute(
        """INSERT INTO muse_space_widgets(id, space_id, widget_order, widget_kind, title, config_json, created_at, updated_at)
           VALUES ('msw-upg-1', 'mspace-upg-1', 1, 'kpi_strip', 'Live Pulse', '{}', 9950, 9950)"""
    )
    db.execute(
        """INSERT INTO muse_heartbeats(id, name, kind, description, interval_minutes, quiet_when_calm, enabled, last_run_at, last_status, last_summary, next_run_at, created_at, updated_at)
           VALUES ('mhb-upg-1', 'Approval Nudge', 'approval_nudge', 'Ping only when waiting.', 30, 1, 0, 9950, 'calm', 'All clear.', NULL, 9950, 9950)"""
    )
    db.execute(
        """INSERT INTO muse_heartbeat_runs(id, heartbeat_id, heartbeat_name_snapshot, status, headline, detail, action_prompt, target_kind, unread, created_at, acknowledged_at)
           VALUES ('mhbr-upg-1', 'mhb-upg-1', 'Approval Nudge', 'dismissed', '1 item waiting', 'Reviewed.', '', 'apps', 0, 9950, 9951)"""
    )
    db.commit()


def verify_schema26_to_27_and_rollback(mu01_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu02-26-27-")
    try:
        data = b19_upgrade.launch(mu01_path, root, seed=True)
        backup = root / "backup-v26.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 26
            mu01_upgrade.verify_v26_schema_objects(db)
            b20_upgrade.populate_schema24_full(db)
            seed_v25_mobile_rows(db)
            mu01_upgrade.seed_muse_v26_rows(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 26
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Upgrade 26 -> 27 under MU.02 candidate
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 27
            verify_v27_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 55)
            assert counts["minions"] == 50
            assert counts["muse_threads"] == 1
            seed_mu02_v27_rows(new)
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Reopen under MU.02 candidate and confirm Spaces & Heartbeats persist cleanly
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 27
            verify_v27_schema_objects(reopened)
            assert reopened.execute("SELECT COUNT(*) FROM muse_spaces").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_space_widgets").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_heartbeats").fetchone()[0] == 1
            assert reopened.execute("SELECT COUNT(*) FROM muse_heartbeat_runs").fetchone()[0] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Clean restore untouched v26 backup and relaunch real MU.01
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(data) + suffix)
            if p.exists():
                p.unlink()
        with closing(sqlite3.connect(backup)) as src, closing(sqlite3.connect(data)) as dst:
            src.backup(dst)
        b19_upgrade.launch(mu01_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as restored:
            assert b19_upgrade.check_version(restored) == 26
            assert b19_upgrade.compare_tables_exact(old, restored, 55) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "upgrade_path": "26 (MU.01) -> 27 (MU.02) -> restored 26",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "spaces_and_heartbeats_persisted_across_reopen": True,
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def verify_schema8_to_27_and_rollback(b7_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu02-8-27-")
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
            assert b19_upgrade.check_version(new) == 27
            verify_v27_schema_objects(new)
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
            assert b19_upgrade.check_version(reopened) == 27
            verify_v27_schema_objects(reopened)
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
            "upgrade_path": "8 (B7) -> 27 (MU.02) -> restored 8",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "rollback_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, mu01_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    mu01_path = Path(mu01_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, mu01_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    mu01_sha = b19_upgrade.sha256_file(mu01_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert mu01_sha == EXPECTED_MU01_SHA256, f"MU.01 SHA mismatch: {mu01_sha}"

    s26 = verify_schema26_to_27_and_rollback(mu01_path, cand_path)
    s8 = verify_schema8_to_27_and_rollback(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "mu01_sha256": mu01_sha,
                "candidate_sha256": cand_sha,
                "verified_v27_tables_count": 59,
                "verified_v27_indexes_count": len(EXPECTED_V27_INDEXES),
                "schema26_to_27_and_rollback": s26,
                "schema8_to_27_and_rollback": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/mu-02/upgrade.py <b7-exe> <mu01-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
