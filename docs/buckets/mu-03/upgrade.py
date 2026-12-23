"""Bucket MU.03 Packaged Continuity & Upgrade/Rollback Verifier.
MU.03 introduces zero schema migrations (preserves schema v27 across all 59 tables & 97 indexes,
storing non-secret voice preferences in `settings` and optional Cloud Realtime keys strictly in
OS `SecretStore`). Exercises real packaged Windows binaries with strictly isolated data:
1. MU.02 (schema 27, mbots-mu02.exe) -> MU.03 candidate (schema 27, mbots.exe)
   continuity across ALL 59 populated tables + reopen with zero drift.
2. B7 (schema 8, mbots-b7.exe) -> MU.03 candidate (schema 27, mbots.exe)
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
_mu02_spec = importlib.util.spec_from_file_location(
    "mu02_upgrade",
    _buckets_dir / "mu-02" / "upgrade.py",
)
mu02_upgrade = importlib.util.module_from_spec(_mu02_spec)
_mu02_spec.loader.exec_module(mu02_upgrade)

EXPECTED_B7_SHA256 = "bb2331670d67f6136fef8569b1bf5f247ee21f133663d89e980b76822de28bde"
EXPECTED_MU02_SHA256 = "42110b90a734a19e29b951b0eede83bc0ffc60be6b6dc860e82dd9801fe8572a"


def verify_mu02_to_mu03_continuity(mu02_path: Path, cand_path: Path) -> dict:
    root = b19_upgrade.make_disposable_root("mbots-mu03-27-27-")
    try:
        data = b19_upgrade.launch(mu02_path, root, seed=True)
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

        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as new:
            assert b19_upgrade.check_version(new) == 27
            mu02_upgrade.verify_v27_schema_objects(new)
            counts = b19_upgrade.compare_tables_exact(old, new, 59)
            assert counts["minions"] == 50
            assert counts["muse_spaces"] == 1
            assert counts["muse_heartbeats"] == 1
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        b19_upgrade.launch(cand_path, root)
        with closing(sqlite3.connect(backup)) as old, closing(sqlite3.connect(data)) as reopened:
            assert b19_upgrade.check_version(reopened) == 27
            assert b19_upgrade.compare_tables_exact(old, reopened, 59) == counts
        assert b19_upgrade.workspace_file_hashes(root / "bots") == before_files

        return {
            "continuity": "27 (MU.02) -> 27 (MU.03)",
            "preserved_tables_count": len(counts),
            "workspace_files_verified": len(before_files),
            "zero_drift_verified": True,
        }
    finally:
        b19_upgrade.cleanup_root(root)


def main(b7_arg: str, mu02_arg: str, cand_arg: str):
    b7_path = Path(b7_arg).resolve()
    mu02_path = Path(mu02_arg).resolve()
    cand_path = Path(cand_arg).resolve()
    for p in (b7_path, mu02_path, cand_path):
        assert p.is_file(), f"Executable does not exist: {p}"

    b7_sha = b19_upgrade.sha256_file(b7_path)
    mu02_sha = b19_upgrade.sha256_file(mu02_path)
    cand_sha = b19_upgrade.sha256_file(cand_path)
    assert b7_sha == EXPECTED_B7_SHA256, f"B7 SHA mismatch: {b7_sha}"
    assert mu02_sha == EXPECTED_MU02_SHA256, f"MU.02 SHA mismatch: {mu02_sha}"

    s27 = verify_mu02_to_mu03_continuity(mu02_path, cand_path)
    s8 = mu02_upgrade.verify_schema8_to_27_and_rollback(b7_path, cand_path)

    print(
        json.dumps(
            {
                "b7_sha256": b7_sha,
                "mu02_sha256": mu02_sha,
                "candidate_sha256": cand_sha,
                "verified_v27_tables_count": 59,
                "verified_v27_indexes_count": len(mu02_upgrade.EXPECTED_V27_INDEXES),
                "schema27_continuity": s27,
                "schema8_to_27_and_rollback": s8,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python docs/buckets/mu-03/upgrade.py <b7-exe> <mu02-exe> <candidate-exe>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
