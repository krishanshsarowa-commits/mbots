fn main() {
    if let Err(err) = mbots_lib::run_mobile_gateway_test_harness() {
        eprintln!("mobile_gateway_harness error: {err}");
        std::process::exit(1);
    }
}
