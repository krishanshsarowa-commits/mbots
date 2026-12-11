use crate::db::{now_unix_ms, validate_minion_fields, Database, Minion};
use crate::workspace::{MinionInstructions, MinionMetadata, WorkspaceRoot};
use std::path::PathBuf;

pub fn create_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
    instructions: Option<&str>,
) -> Result<Minion, String> {
    let (clean_name, clean_char, clean_palette) =
        validate_minion_fields(name, character_id, palette_id)?;
    let role = db.get_role(role_id)?;
    let existing_folders = db.list_minion_folders()?;
    let folder = workspace.allocate_unique_folder(&clean_name, &existing_folders)?;
    let created_at = now_unix_ms();

    let instructions_body = match instructions {
        Some(text) if !text.trim().is_empty() => text.trim(),
        _ => role.instructions.as_str(),
    };

    let metadata = MinionMetadata {
        name: clean_name.clone(),
        role_id: role.id.clone(),
        role_name: role.name.clone(),
        character_id: clean_char.clone(),
        palette_id: clean_palette.clone(),
        created_at,
    };

    let created_dir =
        workspace.create_minion_workspace(&folder, &metadata, &role.purpose, instructions_body)?;

    match db.insert_minion(
        &clean_name,
        &role.id,
        &clean_char,
        &clean_palette,
        &folder,
        created_at,
    ) {
        Ok(minion) => Ok(minion),
        Err(err) => {
            let _ = std::fs::remove_dir_all(&created_dir);
            Err(err)
        }
    }
}

pub fn update_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
) -> Result<Minion, String> {
    let updated = db.update_minion(id, name, role_id, character_id, palette_id)?;
    let role = db.get_role(&updated.role_id)?;
    let metadata = MinionMetadata {
        name: updated.name.clone(),
        role_id: role.id.clone(),
        role_name: role.name.clone(),
        character_id: updated.character_id.clone(),
        palette_id: updated.palette_id.clone(),
        created_at: updated.created_at,
    };
    // Updating a minion keeps its folder unchanged and does NOT rewrite AGENTS.md.
    workspace.update_minion_metadata(&updated.folder, &metadata)?;
    Ok(updated)
}

pub fn get_minion_instructions_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<MinionInstructions, String> {
    let minion = db.get_minion(id)?;
    let role = db.get_role(&minion.role_id)?;
    workspace.read_or_recreate_instructions(
        &minion.folder,
        &minion.name,
        &role.name,
        &role.purpose,
        &role.instructions,
    )
}

pub fn set_minion_instructions_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
    content: &str,
) -> Result<(), String> {
    let minion = db.get_minion(id)?;
    workspace.write_instructions(&minion.folder, content)
}

pub fn let_go_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<Option<PathBuf>, String> {
    let minion = db.get_minion(id)?;
    let archived = workspace.archive_minion_folder(&minion.folder)?;
    db.delete_minion(id)?;
    Ok(archived)
}

pub fn resolve_minion_folder_for_open(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<PathBuf, String> {
    let minion = db.get_minion(id)?;
    workspace.ensure_folder_exists(&minion.folder)
}

const SEED_CHARACTERS: &[&str] = &[
    "bramble", "kip", "mochi", "cobalt", "zinnia", "pebble", "tango", "fennel", "opal", "wren",
    "clover", "saffron",
];

const SEED_PALETTES: &[&str] = &[
    "indigo", "coral", "mint", "amber", "berry", "teal", "sky", "slate",
];

const SEED_ROLES: &[&str] = &[
    "ceo", "cfo", "sales", "marketing", "hr", "support", "ops", "analyst",
];

const SEED_NAMES: &[&str] = &[
    "Bramble", "Kip", "Mochi", "Cobalt", "Zinnia", "Pebble", "Tango", "Fennel", "Opal", "Wren",
    "Clover", "Saffron", "Maple", "Juniper", "Biscuit", "Hazel", "Cinder", "Pippin", "Fig", "Lark",
    "Cedar", "Nori", "Sorrel", "Plum", "Thistle", "Truffle", "Alder", "Ginger", "Rowan", "Kestrel",
    "Barley", "Linden", "Nutmeg", "Mallow", "Quince", "Borage", "Marigold", "Yarrow", "Vesper",
    "Pecan", "Huckle", "Sable", "Briar", "Tansy", "Coriander", "Sumac", "Dill", "Spruce", "Ochre",
    "Flint",
];

/// Seeds `count` realistic minions (3 pinned) when the DB is currently empty.
/// Only invoked when explicit temp-dir overrides (`MBOTS_DATA_DIR` and `MBOTS_MINIONS_ROOT`) are set.
pub fn seed_dev_minions(
    db: &Database,
    workspace: &WorkspaceRoot,
    count: usize,
) -> Result<usize, String> {
    if count == 0 || db.minion_count()? > 0 {
        return Ok(0);
    }

    let capped = count.min(200);
    let mut created_ids = Vec::with_capacity(capped);

    for i in 0..capped {
        let base_name = SEED_NAMES[i % SEED_NAMES.len()];
        let name = if i < SEED_NAMES.len() {
            base_name.to_string()
        } else {
            format!("{base_name} {}", (i / SEED_NAMES.len()) + 1)
        };
        let role_id = SEED_ROLES[i % SEED_ROLES.len()];
        let character_id = SEED_CHARACTERS[i % SEED_CHARACTERS.len()];
        let palette_id = SEED_PALETTES[i % SEED_PALETTES.len()];

        let minion = create_minion_impl(
            db,
            workspace,
            &name,
            role_id,
            character_id,
            palette_id,
            None,
        )?;
        created_ids.push(minion.id);
    }

    for id in created_ids.iter().take(3) {
        db.set_minion_pinned(id, true)?;
    }

    Ok(created_ids.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::PIN_LIMIT_ERROR;
    use crate::workspace::{AGENTS_FILENAME, LET_GO_DIR, MEMORY_FILENAME, METADATA_FILENAME};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    struct TestEnv {
        root_dir: PathBuf,
        db: Database,
        workspace: WorkspaceRoot,
    }

    impl TestEnv {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("time")
                .as_nanos();
            let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
            let root_dir = std::env::temp_dir().join(format!("mbots-svc-{label}-{unique}-{seq}"));
            let db_path = root_dir.join("data").join("mbots.db");
            let ws_path = root_dir.join("minions");

            let db = Database::open(&db_path).expect("open temp db");
            let workspace = WorkspaceRoot::new(ws_path).expect("open temp workspace");
            Self {
                root_dir,
                db,
                workspace,
            }
        }
    }

    impl Drop for TestEnv {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root_dir);
        }
    }

    #[test]
    fn role_crud_reset_and_delete_protection() {
        let env = TestEnv::new("roles");

        // Built-ins seeded
        let roles = env.db.list_roles().expect("list roles");
        assert_eq!(roles.len(), 8);
        assert!(roles.iter().all(|r| r.builtin && !r.is_modified));

        // Update built-in role marks it modified; reset restores defaults
        let edited = env
            .db
            .update_role(
                "ceo",
                "Chief Executive",
                "Leads company strategy",
                "Custom CEO instructions.",
                "amber",
            )
            .expect("update builtin");
        assert!(edited.is_modified);
        assert_eq!(edited.name, "Chief Executive");

        let restored = env.db.reset_role("ceo").expect("reset builtin");
        assert!(!restored.is_modified);
        assert_eq!(restored.name, "CEO");
        assert_eq!(restored.tone, "accent");

        // Built-in roles cannot be deleted
        assert!(env.db.delete_role("ceo").is_err());

        // Custom role lifecycle
        let custom = env
            .db
            .create_role(
                "Legal Advisor",
                "Reviews contracts and spots risk",
                "Flag risky clauses and ask the owner before signing.",
                "violet",
            )
            .expect("create custom role");
        assert!(!custom.builtin);
        assert_eq!(custom.id.len(), 16);

        // Cannot reset custom role
        assert!(env.db.reset_role(&custom.id).is_err());

        // Assign a minion to custom role -> delete must be refused
        let minion = create_minion_impl(
            &env.db,
            &env.workspace,
            "Opal",
            &custom.id,
            "opal",
            "berry",
            None,
        )
        .expect("hire minion with custom role");

        let delete_err = env
            .db
            .delete_role(&custom.id)
            .expect_err("delete used custom role should fail");
        assert!(delete_err.contains("currently assigned"));

        // Let go of minion -> delete now succeeds
        let_go_minion_impl(&env.db, &env.workspace, &minion.id).expect("let go minion");
        env.db
            .delete_role(&custom.id)
            .expect("delete unused custom role");
    }

    #[test]
    fn minion_create_writes_workspace_files_and_deduplicates_slugs() {
        let env = TestEnv::new("create");

        let m1 = create_minion_impl(
            &env.db,
            &env.workspace,
            "Bramble",
            "ceo",
            "bramble",
            "amber",
            Some("Focus on Q3 revenue goals."),
        )
        .expect("create first minion");
        assert_eq!(m1.folder, "bramble");

        let dir1 = env.workspace.path().join(&m1.folder);
        assert!(dir1.join(AGENTS_FILENAME).is_file());
        assert!(dir1.join(MEMORY_FILENAME).is_file());
        assert!(dir1.join(METADATA_FILENAME).is_file());

        let agents = std::fs::read_to_string(dir1.join(AGENTS_FILENAME)).expect("read AGENTS.md");
        assert!(agents.contains("# Bramble"));
        assert!(agents.contains("**Role:** CEO"));
        assert!(agents.contains("Focus on Q3 revenue goals."));

        let memory = std::fs::read_to_string(dir1.join(MEMORY_FILENAME)).expect("read MEMORY.md");
        assert!(memory.contains("## About the business"));
        assert!(memory.contains("## Ongoing work"));
        assert!(memory.contains("## Things to remember"));

        let meta_raw =
            std::fs::read_to_string(dir1.join(METADATA_FILENAME)).expect("read minion.json");
        let meta: MinionMetadata = serde_json::from_str(&meta_raw).expect("parse minion.json");
        assert_eq!(meta.name, "Bramble");
        assert_eq!(meta.role_id, "ceo");
        assert_eq!(meta.role_name, "CEO");
        assert_eq!(meta.character_id, "bramble");
        assert_eq!(meta.palette_id, "amber");

        // Second & third minions with same name get -2, -3 slugs
        let m2 = create_minion_impl(&env.db, &env.workspace, "Bramble", "cfo", "kip", "sky", None)
            .expect("create second");
        let m3 =
            create_minion_impl(&env.db, &env.workspace, "Bramble", "ops", "mochi", "mint", None)
                .expect("create third");
        assert_eq!(m2.folder, "bramble-2");
        assert_eq!(m3.folder, "bramble-3");
    }

    #[test]
    fn rename_and_role_change_keep_folder_and_preserve_agents_md() {
        let env = TestEnv::new("rename");

        let m = create_minion_impl(
            &env.db,
            &env.workspace,
            "Cobalt",
            "sales",
            "cobalt",
            "indigo",
            Some("My custom sales playbook."),
        )
        .expect("hire");
        assert_eq!(m.folder, "cobalt");

        let agents_path = env.workspace.path().join(&m.folder).join(AGENTS_FILENAME);
        let original_agents = std::fs::read_to_string(&agents_path).expect("read original");

        let updated = update_minion_impl(
            &env.db,
            &env.workspace,
            &m.id,
            "Captain Cobalt",
            "marketing",
            "tango",
            "coral",
        )
        .expect("update minion");

        assert_eq!(updated.name, "Captain Cobalt");
        assert_eq!(updated.role_id, "marketing");
        assert_eq!(updated.folder, "cobalt");
        assert_eq!(
            std::fs::read_to_string(&agents_path).expect("read after rename"),
            original_agents
        );

        let meta_raw = std::fs::read_to_string(
            env.workspace.path().join(&m.folder).join(METADATA_FILENAME),
        )
        .expect("read updated minion.json");
        let meta: MinionMetadata = serde_json::from_str(&meta_raw).expect("parse minion.json");
        assert_eq!(meta.name, "Captain Cobalt");
        assert_eq!(meta.role_id, "marketing");
        assert_eq!(meta.role_name, "Marketing Lead");
    }

    #[test]
    fn instructions_round_trip_and_recreate_if_missing() {
        let env = TestEnv::new("instructions");
        let m = create_minion_impl(&env.db, &env.workspace, "Kip", "ops", "kip", "teal", None)
            .expect("hire");

        let loaded =
            get_minion_instructions_impl(&env.db, &env.workspace, &m.id).expect("read initial");
        assert!(!loaded.recreated);
        assert!(loaded.content.contains("# Kip"));

        // Save through command -> updates disk atomically
        set_minion_instructions_impl(&env.db, &env.workspace, &m.id, "# Kip\n\nUpdated rules.")
            .expect("save instructions");
        let agents_path = env.workspace.path().join(&m.folder).join(AGENTS_FILENAME);
        assert_eq!(
            std::fs::read_to_string(&agents_path).expect("read disk"),
            "# Kip\n\nUpdated rules."
        );

        // External disk edit is reflected on next read
        std::fs::write(&agents_path, "# Kip\n\nEdited externally.").expect("external edit");
        let external =
            get_minion_instructions_impl(&env.db, &env.workspace, &m.id).expect("read external");
        assert!(!external.recreated);
        assert_eq!(external.content, "# Kip\n\nEdited externally.");

        // Deleting AGENTS.md causes automatic recreation with recreated = true
        std::fs::remove_file(&agents_path).expect("remove AGENTS.md");
        let recreated = get_minion_instructions_impl(&env.db, &env.workspace, &m.id)
            .expect("recreate missing");
        assert!(recreated.recreated);
        assert!(recreated.content.contains("# Kip"));
        assert!(recreated.content.contains("Operations Manager"));
        assert!(agents_path.is_file());
    }

    #[test]
    fn pin_limit_enforces_max_three() {
        let env = TestEnv::new("pins");
        let mut ids = Vec::new();
        for name in ["One", "Two", "Three", "Four"] {
            let m = create_minion_impl(
                &env.db,
                &env.workspace,
                name,
                "support",
                "wren",
                "sky",
                None,
            )
            .expect("hire");
            ids.push(m.id);
        }

        for id in &ids[0..3] {
            let pinned = env.db.set_minion_pinned(id, true).expect("pin minion");
            assert!(pinned.pinned_at.is_some());
        }

        let err = env
            .db
            .set_minion_pinned(&ids[3], true)
            .expect_err("4th pin should fail");
        assert_eq!(err, PIN_LIMIT_ERROR);

        // Unpin one -> 4th now succeeds
        let unpinned = env.db.set_minion_pinned(&ids[0], false).expect("unpin");
        assert!(unpinned.pinned_at.is_none());

        let fourth = env
            .db
            .set_minion_pinned(&ids[3], true)
            .expect("pin 4th after unpin");
        assert!(fourth.pinned_at.is_some());
    }

    #[test]
    fn let_go_moves_folder_to_archive_and_deletes_db_row() {
        let env = TestEnv::new("letgo");
        let m = create_minion_impl(
            &env.db,
            &env.workspace,
            "Zinnia",
            "hr",
            "zinnia",
            "berry",
            None,
        )
        .expect("hire");
        let original_dir = env.workspace.path().join(&m.folder);
        assert!(original_dir.is_dir());

        let archived = let_go_minion_impl(&env.db, &env.workspace, &m.id)
            .expect("let go")
            .expect("archived path");

        let expected_let_go = std::fs::canonicalize(env.workspace.path().join(LET_GO_DIR))
            .expect("canonical let-go dir");
        assert!(!original_dir.exists());
        assert!(archived.starts_with(&expected_let_go));
        assert!(archived.join(AGENTS_FILENAME).is_file());
        assert!(archived.join(MEMORY_FILENAME).is_file());
        assert!(archived.join(METADATA_FILENAME).is_file());
        assert!(env.db.list_minions().expect("list").is_empty());
    }

    #[test]
    fn dev_seeder_creates_fifty_minions_with_three_pinned() {
        let env = TestEnv::new("seed");
        let seeded = seed_dev_minions(&env.db, &env.workspace, 50).expect("seed 50");
        assert_eq!(seeded, 50);

        let minions = env.db.list_minions().expect("list seeded");
        assert_eq!(minions.len(), 50);
        let pinned_count = minions.iter().filter(|m| m.pinned_at.is_some()).count();
        assert_eq!(pinned_count, 3);

        // Calling again is a no-op once minions exist
        let second = seed_dev_minions(&env.db, &env.workspace, 50).expect("second seed");
        assert_eq!(second, 0);
    }
}
