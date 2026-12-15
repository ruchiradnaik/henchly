// Desktop entry, for quick checks on a computer; the phone uses lib.rs's mobile entry point.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    henchly_mobile_lib::run()
}
