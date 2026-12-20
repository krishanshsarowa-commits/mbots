use crate::db::{validate_minion_fields, BotChoice, Database, HireTransaction, Minion};
use crate::workspace::{MinionInstructions, MinionMetadata, RunLogEntry, WorkspaceRoot};
use std::path::{Path, PathBuf};

pub fn migrate_legacy_data_dir_if_needed(target_data_dir: &Path) -> Result<bool, String> {
    let target_db = target_data_dir.join("mbots.db");
    if target_db.exists() {
        return Ok(false);
    }
    let Some(dir_name) = target_data_dir.file_name().and_then(|n| n.to_str()) else {
        return Ok(false);
    };
    if dir_name != "com.mbots.desktop" {
        return Ok(false);
    }
    let Some(parent) = target_data_dir.parent() else {
        return Ok(false);
    };
    let legacy_dir = parent.join("com.mbots.app");
    let legacy_db = legacy_dir.join("mbots.db");
    if !legacy_db
        .try_exists()
        .map_err(|e| format!("Cannot check previous app data: {e}"))?
    {
        return Ok(false);
    }

    std::fs::create_dir_all(target_data_dir)
        .map_err(|e| format!("Failed to create new app data directory: {e}"))?;

    // SQLite snapshots committed WAL pages consistently, even if B1 is still open.
    // Publish only a complete snapshot, without replacing a concurrent launch's DB.
    let source = rusqlite::Connection::open_with_flags(
        &legacy_db,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|e| format!("Cannot open previous app data: {e}"))?;
    let snapshot = tempfile::NamedTempFile::new_in(target_data_dir)
        .map_err(|e| format!("Cannot prepare data migration: {e}"))?;
    source
        .backup(rusqlite::DatabaseName::Main, snapshot.path(), None)
        .map_err(|e| format!("Cannot migrate previous app data: {e}"))?;
    match snapshot.persist_noclobber(&target_db) {
        Ok(_) => {}
        Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        Err(e) => return Err(format!("Cannot save migrated app data: {e}")),
    }
    Ok(true)
}

pub fn create_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
    instructions: Option<&str>,
) -> Result<Minion, String> {
    create_minion_with_choice_impl(
        db,
        workspace,
        name,
        role_id,
        character_id,
        palette_id,
        instructions,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn create_minion_with_choice_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
    instructions: Option<&str>,
    choice: Option<&BotChoice>,
) -> Result<Minion, String> {
    with_hire(db, |tx, dirs| {
        create_in_transaction_with_choice(
            tx,
            dirs,
            workspace,
            name,
            role_id,
            character_id,
            palette_id,
            instructions,
            choice,
        )
    })
}

pub(crate) fn with_hire<T>(
    db: &Database,
    work: impl FnOnce(&HireTransaction<'_>, &mut Vec<PathBuf>) -> Result<T, String>,
) -> Result<T, String> {
    let mut dirs = Vec::new();
    let result = db.hire_transaction(|tx| work(tx, &mut dirs));
    if result.is_err() {
        // Only paths successfully created by this operation, including partial workspaces.
        for path in dirs.into_iter().rev() {
            if let Err(error) = std::fs::remove_dir_all(path) {
                eprintln!("Could not remove an incomplete workspace: {error}");
            }
        }
    }
    result
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn create_in_transaction(
    db: &HireTransaction<'_>,
    created_dirs: &mut Vec<PathBuf>,
    workspace: &WorkspaceRoot,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
    instructions: Option<&str>,
) -> Result<Minion, String> {
    create_in_transaction_with_choice(
        db,
        created_dirs,
        workspace,
        name,
        role_id,
        character_id,
        palette_id,
        instructions,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn create_in_transaction_with_choice(
    db: &HireTransaction<'_>,
    created_dirs: &mut Vec<PathBuf>,
    workspace: &WorkspaceRoot,
    name: &str,
    role_id: &str,
    character_id: &str,
    palette_id: &str,
    instructions: Option<&str>,
    choice: Option<&BotChoice>,
) -> Result<Minion, String> {
    let (clean_name, clean_char, clean_palette) =
        validate_minion_fields(name, character_id, palette_id)?;
    let role = db.get_role(role_id)?;
    let existing_folders = db.list_minion_folders()?;
    let folder = workspace.allocate_unique_folder(&clean_name, &existing_folders)?;
    let created_at = db.next_minion_created_at()?;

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

    workspace.create_minion_workspace(
        &folder, &metadata, &role.purpose, instructions_body, created_dirs,
    )?;

    db.insert_minion_with_choice(
        &clean_name,
        &role.id,
        &clean_char,
        &clean_palette,
        &folder,
        created_at,
        choice,
        None,
    )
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
    // Updating a minion keeps its folder unchanged, refreshes the app-managed
    // AGENTS.md header, and leaves the instruction body untouched byte-for-byte.
    workspace.update_minion_metadata(&updated.folder, &metadata)?;
    workspace.refresh_minion_instructions_header(
        &updated.folder,
        &updated.name,
        &role.name,
        &role.purpose,
    )?;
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
    let role = db.get_role(&minion.role_id)?;
    workspace.write_instructions(
        &minion.folder,
        &minion.name,
        &role.name,
        &role.purpose,
        content,
    )
}

pub fn let_go_minion_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<Option<PathBuf>, String> {
    let minion = db.get_minion(id)?;
    let _ = crate::library::sync_minion_workspace_after_turn(
        db,
        workspace,
        id,
        crate::library::LibraryTurnContext::default(),
    );
    let archived = workspace.archive_minion_folder(&minion.folder)?;
    let archived_rel_prefix = archived
        .as_ref()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|name| format!("{}/{name}", crate::workspace::LET_GO_DIR));
    db.delete_minion_and_archive_library(id, &minion.folder, archived_rel_prefix.as_deref())?;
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

pub fn get_minion_memory_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<String, String> {
    let minion = db.get_minion(id)?;
    workspace.read_or_recreate_memory(&minion.folder, &minion.name)
}

pub fn set_minion_memory_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
    content: &str,
) -> Result<(), String> {
    let minion = db.get_minion(id)?;
    workspace.write_memory(&minion.folder, content)
}

pub fn get_minion_run_log_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    id: &str,
) -> Result<String, String> {
    let minion = db.get_minion(id)?;
    workspace.read_run_log(&minion.folder)
}

pub fn append_minion_run_log_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    minion_id: &str,
    entry: &RunLogEntry,
) -> Result<(), String> {
    let minion = db.get_minion(minion_id)?;
    workspace.append_run_log(&minion.folder, &minion.name, entry)
}

pub fn read_minion_grounding_impl(
    db: &Database,
    workspace: &WorkspaceRoot,
    minion_id: &str,
) -> Result<(PathBuf, String, String), String> {
    let minion = db.get_minion(minion_id)?;
    let role = db.get_role(&minion.role_id)?;
    let dir = workspace.ensure_folder_exists(&minion.folder)?;
    let agents = workspace.read_agents_raw(
        &minion.folder,
        &minion.name,
        &role.name,
        &role.purpose,
        &role.instructions,
    )?;
    let memory = workspace.read_or_recreate_memory(&minion.folder, &minion.name)?;
    Ok((dir, agents, memory))
}

const SEED_CHARACTERS: &[&str] = &[
    "bramble", "kip", "mochi", "cobalt", "zinnia", "pebble", "tango", "fennel", "opal", "wren",
    "clover", "saffron",
];

const SEED_PALETTES: &[&str] = &[
    "sky", "amber", "lilac", "indigo", "coral", "mint", "berry", "teal", "slate",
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
    use crate::workspace::{
        extract_agents_body, AGENTS_FILENAME, HEADER_END_MARKER, HEADER_START_MARKER, LET_GO_DIR,
        MEMORY_FILENAME, METADATA_FILENAME,
    };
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
        assert!(agents.starts_with(HEADER_START_MARKER));
        assert!(agents.contains(HEADER_END_MARKER));
        assert!(agents.contains("# Bramble"));
        assert!(agents.contains("**Role:** CEO"));
        assert!(agents.contains("MEMORY.md"));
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
    fn rename_and_role_change_keep_folder_refresh_header_and_preserve_body() {
        let env = TestEnv::new("rename");
        let original_body = "  My custom sales playbook.\n\nKeep Friday updates short.  ";

        let m = create_minion_impl(
            &env.db,
            &env.workspace,
            "Cobalt",
            "sales",
            "cobalt",
            "indigo",
            None,
        )
        .expect("hire");
        assert_eq!(m.folder, "cobalt");

        // Save body with exact whitespace/newlines so we can assert byte-for-byte preservation.
        set_minion_instructions_impl(&env.db, &env.workspace, &m.id, original_body)
            .expect("save body");

        let agents_path = env.workspace.path().join(&m.folder).join(AGENTS_FILENAME);
        let before_disk = std::fs::read_to_string(&agents_path).expect("read before rename");
        let before_tail = before_disk
            .split_once(HEADER_END_MARKER)
            .expect("header end marker")
            .1
            .to_string();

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

        let after_disk = std::fs::read_to_string(&agents_path).expect("read after rename");
        assert!(after_disk.starts_with(HEADER_START_MARKER));
        assert!(after_disk.contains("# Captain Cobalt"));
        assert!(after_disk.contains("**Role:** Marketing Lead"));
        assert!(!after_disk.contains("# Cobalt\n"));
        assert!(!after_disk.contains("**Role:** Sales Executive"));

        // Everything after the end marker is preserved byte-for-byte.
        let after_tail = after_disk
            .split_once(HEADER_END_MARKER)
            .expect("header end marker after rename")
            .1;
        assert_eq!(after_tail, before_tail);
        assert_eq!(extract_agents_body(&after_disk), original_body);

        let loaded = get_minion_instructions_impl(&env.db, &env.workspace, &m.id)
            .expect("load after rename");
        assert_eq!(loaded.content, original_body);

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
    fn instructions_round_trip_excludes_header_handles_markerless_and_recreates() {
        let env = TestEnv::new("instructions");
        let m = create_minion_impl(&env.db, &env.workspace, "Kip", "ops", "kip", "teal", None)
            .expect("hire");

        let loaded =
            get_minion_instructions_impl(&env.db, &env.workspace, &m.id).expect("read initial");
        assert!(!loaded.recreated);
        assert!(!loaded.content.contains(HEADER_START_MARKER));
        assert!(!loaded.content.contains(HEADER_END_MARKER));
        assert!(!loaded.content.contains("# Kip"));
        assert!(!loaded.content.contains("**Role:**"));
        assert!(!loaded.content.contains("---"));
        assert!(loaded.content.contains("Operations Manager"));

        // Save through command -> writes header + body on disk, returns only body on read
        set_minion_instructions_impl(
            &env.db,
            &env.workspace,
            &m.id,
            "Updated plain rules.\nKeep checklists crisp.",
        )
        .expect("save instructions");
        let agents_path = env.workspace.path().join(&m.folder).join(AGENTS_FILENAME);
        let disk_after_save = std::fs::read_to_string(&agents_path).expect("read disk");
        assert!(disk_after_save.starts_with(HEADER_START_MARKER));
        assert!(disk_after_save.contains("# Kip"));
        assert!(disk_after_save.contains("**Role:** Operations Manager"));
        assert!(disk_after_save.contains("MEMORY.md"));
        assert!(disk_after_save.contains(HEADER_END_MARKER));
        assert!(disk_after_save.ends_with("Updated plain rules.\nKeep checklists crisp.\n"));

        let round_tripped =
            get_minion_instructions_impl(&env.db, &env.workspace, &m.id).expect("round-trip");
        assert_eq!(
            round_tripped.content,
            "Updated plain rules.\nKeep checklists crisp."
        );

        // File without markers (hand-edited or older): whole file treated as body,
        // and header is added on next save.
        std::fs::write(&agents_path, "Hand-edited instructions without markers.")
            .expect("external edit");
        let markerless =
            get_minion_instructions_impl(&env.db, &env.workspace, &m.id).expect("read markerless");
        assert!(!markerless.recreated);
        assert_eq!(
            markerless.content,
            "Hand-edited instructions without markers."
        );

        set_minion_instructions_impl(&env.db, &env.workspace, &m.id, &markerless.content)
            .expect("save markerless");
        let with_header = std::fs::read_to_string(&agents_path).expect("read after save");
        assert!(with_header.starts_with(HEADER_START_MARKER));
        assert!(with_header.contains(HEADER_END_MARKER));
        assert_eq!(
            extract_agents_body(&with_header),
            "Hand-edited instructions without markers."
        );

        // Deleting AGENTS.md causes automatic recreation with header on disk and body returned
        std::fs::remove_file(&agents_path).expect("remove AGENTS.md");
        let recreated = get_minion_instructions_impl(&env.db, &env.workspace, &m.id)
            .expect("recreate missing");
        assert!(recreated.recreated);
        assert!(!recreated.content.contains("# Kip"));
        assert!(!recreated.content.contains("**Role:**"));
        assert!(recreated.content.contains("Operations Manager"));
        assert!(agents_path.is_file());
        let recreated_disk = std::fs::read_to_string(&agents_path).expect("read recreated disk");
        assert!(recreated_disk.starts_with(HEADER_START_MARKER));
        assert!(recreated_disk.contains("# Kip"));
        assert!(recreated_disk.contains(HEADER_END_MARKER));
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

        let before = chrono::Local::now();
        let archived = let_go_minion_impl(&env.db, &env.workspace, &m.id)
            .expect("let go")
            .expect("archived path");
        let after = chrono::Local::now();

        let expected_let_go = std::fs::canonicalize(env.workspace.path().join(LET_GO_DIR))
            .expect("canonical let-go dir");
        assert!(!original_dir.exists());
        assert!(archived.starts_with(&expected_let_go));
        let archived_name = archived
            .file_name()
            .and_then(|n| n.to_str())
            .expect("archive folder name");
        let stamp = archived_name
            .strip_prefix("zinnia-")
            .expect("archive folder prefixed with minion folder");
        let before_stamp = crate::workspace::format_archive_timestamp(before);
        let after_stamp = crate::workspace::format_archive_timestamp(after);
        assert!(
            stamp >= before_stamp.as_str() && stamp <= after_stamp.as_str(),
            "expected local archive stamp '{stamp}' between '{before_stamp}' and '{after_stamp}'"
        );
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

    #[test]
    fn memory_and_run_log_round_trip() {
        let env = TestEnv::new("memory-log");
        let m = create_minion_impl(&env.db, &env.workspace, "Kip", "cfo", "kip", "sky", None)
            .expect("hire");

        let initial_mem = get_minion_memory_impl(&env.db, &env.workspace, &m.id).expect("read mem");
        assert!(initial_mem.contains("# Memory — Kip"));

        set_minion_memory_impl(&env.db, &env.workspace, &m.id, "# Memory — Kip\n\nCash target: $50k.")
            .expect("save mem");
        let updated_mem = get_minion_memory_impl(&env.db, &env.workspace, &m.id).expect("reread mem");
        assert!(updated_mem.contains("Cash target: $50k."));

        assert!(get_minion_run_log_impl(&env.db, &env.workspace, &m.id)
            .expect("empty log")
            .is_empty());

        append_minion_run_log_impl(
            &env.db,
            &env.workspace,
            &m.id,
            &RunLogEntry {
                thread_title: "Main chat".to_string(),
                provider_label: "Codex".to_string(),
                model: Some("gpt-5".to_string()),
                status: "completed".to_string(),
                user_prompt: "Check our burn rate".to_string(),
                summary: "Monthly burn is $12k with 9 months runway.".to_string(),
            },
        )
        .expect("append log");

        let log = get_minion_run_log_impl(&env.db, &env.workspace, &m.id).expect("read log");
        assert!(log.contains("Main chat (Codex · gpt-5 · completed)"));
        assert!(log.contains("Check our burn rate"));
        assert!(log.contains("Monthly burn is $12k"));
    }

    #[test]
    fn legacy_data_dir_migration_copies_mbots_db_once() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("mbots-legacy-mig-{unique}-{seq}"));
        let legacy = root.join("com.mbots.app");
        let target = root.join("com.mbots.desktop");
        std::fs::create_dir_all(&legacy).expect("create legacy");

        std::fs::write(legacy.join("mbots.db"), b"invalid database").unwrap();
        assert!(migrate_legacy_data_dir_if_needed(&target).is_err());
        assert!(!target.join("mbots.db").exists());
        std::fs::remove_file(legacy.join("mbots.db")).unwrap();
        let db = Database::open(&legacy.join("mbots.db")).expect("open legacy db");
        db.set_setting("theme", "dark").expect("set setting");
        assert!(legacy.join("mbots.db-wal").is_file());

        let migrated = migrate_legacy_data_dir_if_needed(&target).expect("migrate");
        assert!(migrated);
        assert!(target.join("mbots.db").is_file());

        // Second call is a no-op once target db exists
        let second = migrate_legacy_data_dir_if_needed(&target).expect("second migrate");
        assert!(!second);

        let reopened = Database::open(&target.join("mbots.db")).expect("open migrated db");
        assert_eq!(reopened.get_setting("theme").expect("theme"), Some("dark".to_string()));

        drop(reopened);
        drop(db);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn hire_choice_rolls_back_with_workspace() {
        let env = TestEnv::new("hire-choice-rollback");
        let work = env
            .db
            .create_provider_account(
                crate::db::LOCAL_COMPUTER_ID,
                "codex",
                "Codex Isolated",
                Some("gpt-5"),
                None,
            )
            .expect("create isolated account");

        // 1. Valid hire with explicit isolated account + model + effort persists atomically (no sys-* substitution).
        let hired = create_minion_with_choice_impl(
            &env.db,
            &env.workspace,
            "Atlas",
            "sales",
            "bramble",
            "sky",
            None,
            Some(&BotChoice {
                selection_mode: None,
                account_id: Some(work.id.clone()),
                model_id: Some("gpt-5".into()),
                reasoning_effort: Some(crate::db::ReasoningEffort::High),
            }),
        )
        .expect("hire with choice");
        assert_eq!(hired.provider_account_id.as_deref(), Some(work.id.as_str()));
        assert_eq!(hired.provider_id.as_deref(), Some("codex"));
        assert_eq!(hired.model_id.as_deref(), Some("gpt-5"));
        assert_eq!(hired.reasoning_effort, Some(crate::db::ReasoningEffort::High));
        let atlas_dir = env.workspace.resolve_minion_dir(&hired.folder).unwrap();
        assert!(atlas_dir.is_dir());

        // 2. Invalid/disabled account fails after workspace creation -> DB row rolled back AND only newly created folder removed!
        env.db
            .set_provider_account_enabled(&work.id, false)
            .expect("disable account");
        let err = create_minion_with_choice_impl(
            &env.db,
            &env.workspace,
            "RollbackBot",
            "sales",
            "mochi",
            "mint",
            None,
            Some(&BotChoice {
                selection_mode: None,
                account_id: Some(work.id.clone()),
                model_id: Some("gpt-5".into()),
                reasoning_effort: Some(crate::db::ReasoningEffort::Low),
            }),
        )
        .unwrap_err();
        assert!(err.to_lowercase().contains("disabled"));
        assert_eq!(env.db.list_minions().unwrap().len(), 1);
        assert!(!env.workspace.resolve_minion_dir("rollbackbot").unwrap().exists());
        assert!(atlas_dir.is_dir(), "existing workspace folder must remain untouched");

        // 3. Missing account also rolls back folder and DB cleanly.
        assert!(create_minion_with_choice_impl(
            &env.db,
            &env.workspace,
            "GhostBot",
            "sales",
            "kip",
            "amber",
            None,
            Some(&BotChoice {
                selection_mode: None,
                account_id: Some("acct-missing".into()),
                model_id: None,
                reasoning_effort: None,
            }),
        )
        .is_err());
        assert_eq!(env.db.list_minions().unwrap().len(), 1);
        assert!(!env.workspace.resolve_minion_dir("ghostbot").unwrap().exists());
        assert!(atlas_dir.is_dir());
    }
}
