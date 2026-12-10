#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let started_at = std::time::Instant::now();
    mbots_lib::run(started_at);
}
