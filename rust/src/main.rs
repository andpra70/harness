fn main() {
    println("Inserisci un numero:");
    let mut n = std::io::read_line().unwrap();
    let n = n.parse::<i64>().unwrap();
    
    if is_prime(n) {
        println(&format!("{} è primo", n));
    } else {
        println(&format!("{} non è primo", n));
    }
}

fn is_prime(n: i64) -> bool {
    if n <= 1 { return false; }
    if n == 2 { return true; }
    if n % 2 == 0 { return false; }
    
    let mut i = 3;
    while i * i <= n {
        if n % i == 0 { return false; }
        i += 1;
    }
    true
}
