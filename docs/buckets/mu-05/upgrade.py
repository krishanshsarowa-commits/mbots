"""Bucket MU.05 Packaged Continuity & Upgrade/Rollback Verifier.
MU.05 preserves schema v28 (zero schema bump — all 63 tables & 102 verified schema indexes)
while extending the E2EE `mbots-mobile-v1` gateway with the `muse-v1` Companion API namespace.
Exercises real packaged Windows binaries with strictly isolated, disposable data:
1. MU.04 (schema 28, mbots-mu04.exe) -> MU.05 candidate (schema 28, mbots.exe)
   continuity across ALL 63 populated tables + reopen with zero drift, Phone Access &
   Telegram/WhatsApp strictly OFF by default, and workspace files byte-identical.
2. B7 (schema 8, mbots-b7.exe) -> MU.05 candidate (schema 28, mbots.exe)
   -> reopen -> clean restore & relaunch under real mbots-b7.exe.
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
_mu04_spec = importlib.util.spec_from_file_location(
    "mu04_upgrade",
    _buckets_dir / "mu-04" / "upgrade.py",
)
mu04_upgrade = importlib.util.module_from_spec(_mu04_spec)
_mu04_spec.loader.exec_module(mu04_upgrade)

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_MU04_SHA256 = "68c083cfd2a7e63782f321205c9e3e6ed1ff1e6559869f8218aaed9f58c19c5b"


def verify_mu04_to_mu05_continuity(mu04_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu05-28-28-")
    try:
        data = b19_upgrade.launch(mu04_path, root, seed=True)
        backup = root / "backup-v28.db"
        with closing(sqlite3.connect(data)) as db, closing(sqlite3.connect(backup)) as copy:
            assert b19_upgrade.check_version(db) == 28
            mu04_upgrade.verify_v28_schema_objects(db)
            mu04_upgrade.mu02_upgrade.b20_upgrade.populate_schema24_full(db)
            mu04_upgrade.mu02_upgrade.seed_v25_mobile_rows(db)
            mu04_upgrade.mu02_upgrade.mu01_upgrade.seed_muse_v26_rows(db)
            mu04_upgrade.mu02_upgrade.seed_mu02_v27_rows(db)
            mu04_upgrade.seed_mu04_v28_rows(db)
            db.backup(copy)
            assert b19_upgrade.check_version(copy) == 28
        before_files = b19_upgrade.workspace_file_hashes(root / "bots")

        # Launch MU.05 candidate on populated v28 DB
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 28
            mu04_upgrade.verify_v28_schema_objects(new)
            mobile_enabled = new.execute(
                "SELECT enabled FROM mobile_gateway_config WHERE id = 1"
            ).fetchone()[0]
            assert mobile_enabled == 0, f"Expected mobile_gateway_config.enabled = 0, got {mobile_enabled}"
            counts = b19_upgrade.compare_tables_exact(old, new, 63)
            assert counts["minions"] == 50
            assert counts["muse_messengers"] == 2
            assert counts["paired_phones"] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        # Second launch (reopen) under MU.05 candidate -> zero drift
        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 28
            assert b19_upgrade.compare_tables_exact(old, reopened, 63) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "continuity": "28 (MU.04) -> 28 (MU.05)",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "mobile_gateway_default_off_verified": True,
            "zero_drift_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, mu04_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    mu04_path = Path(mu04_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, mu04_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    mu04_sha = b19_upgrade.sha256_file(mu04_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert mu04_sha == EXPECTED_MU04_SHA256, f"MU.04 SHA mismatch: {mu04_sha}"

    s28 = verify_mu04_to_mu05_continuity(mu04_path, cand_path)
    s8 = mu04_upgrade.verify_schema8_to_28_and_rollback(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "mu04_sha256": mu04_sha,
                "candidate_sha256": cand_sha,
                "verified_v28_tables_count": 63,
                "verified_v28_indexes_count": len(mu04_upgrade.EXPECTED_V28_INDEXES),
                "schema28_continuity": s28,
                "schema8_to_28_and_rollback": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/mu-05/upgrade.py <b7-exe> <mu04-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
