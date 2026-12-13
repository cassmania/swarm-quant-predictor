fn main() {
    let t = std::time::Instant::now();
    let r = sq_core::selftest();
    println!("{}\n총 {:.0}ms", r, t.elapsed().as_secs_f64() * 1000.0);
}
