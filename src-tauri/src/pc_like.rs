//! Reviews from PCs like this one come first on a game's page. A player with an RTX 5060 learns more
//! from another RTX 5060, or the card just above or below it, than from an RTX 5090. The site sends
//! the newest reviews; here the ones from a PC like this one move to the top, closest first, and are
//! marked `like_this_pc`. The rest keep the site's order. The core decides it once, so the desktop
//! and the phone list them the same way. It decides which reviews are from the player's own system
//! too, since how a game runs on Windows says little to a player on Linux.

use regex_lite::Regex;
use serde_json::Value;
use std::sync::LazyLock;

/// The graphics card decides most of how a recomp runs, so it counts most, and a review from another
/// kind of card is never "like this PC", however much else matches.
const GPU_SAME: u32 = 4;
const GPU_NEAR: u32 = 2;
const CPU_SAME: u32 = 2;
const CPU_NEAR: u32 = 1;
const RAM_NEAR: u32 = 1;
const SYS_SAME: u32 = 1;

/// A PC as a review describes it.
#[derive(Debug, Default, PartialEq)]
struct Pc {
    cpu: String,
    gpu: String,
    ram_gb: u32,
}

static RAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(\d+)\s*GB$").unwrap());
static GPU_WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\(driver |\b(gpu|graphics|geforce|rtx|gtx|quadro|radeon|rx|arc|iris|uhd|adreno|mali)\b").unwrap());
static CPU_WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(ryzen|threadripper|athlon|epyc|core|xeon|pentium|celeron|apu|snapdragon|apple m\d+)\b|\bi[3579]-\d").unwrap());
static DRIVER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*\(driver [^)]*\)").unwrap());

/// The PC in the line the launcher writes with a review (usage::specs_line): "Windows 11 23H2 ·
/// Ryzen 7 5800X · RTX 3070 (driver 566.36) · 32 GB". Any part can be missing, so each part is told
/// by what it says, not by where it is.
fn read_line(line: &str) -> Pc {
    let mut pc = Pc::default();
    for part in line.split('·').map(str::trim).filter(|p| !p.is_empty()) {
        if let Some(n) = RAM.captures(part).and_then(|c| c[1].parse().ok()) {
            pc.ram_gb = n;
            continue;
        }
        // The processor first: one with graphics inside names them ("Ryzen 7 7840HS w/ Radeon 780M").
        let cpu_like = CPU_WORDS.is_match(part);
        if cpu_like && pc.cpu.is_empty() {
            pc.cpu = part.to_string();
            continue;
        }
        // A Mac names its graphics after its chip ("Apple M2 Pro" twice): the second is the graphics.
        if cpu_like || GPU_WORDS.is_match(part) {
            pc.gpu = DRIVER.replace(part, "").to_string();
        }
    }
    pc
}

/// A review's PC: its line, or the parts older reviews sent one by one.
fn review_pc(x: &Value) -> Pc {
    let text = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or("").trim().to_string();
    let line = text(x.get("specs"));
    if !line.is_empty() {
        return read_line(&line);
    }
    let Some(parts) = x.get("pc") else { return Pc::default() };
    let ram_gb = parts.get("ram").and_then(|r| r.as_u64().or_else(|| r.as_str().and_then(|s| s.trim().parse().ok()))).unwrap_or(0);
    Pc { cpu: text(parts.get("cpu")), gpu: DRIVER.replace(&text(parts.get("gpu")), "").to_string(), ram_gb: ram_gb as u32 }
}

/// A name to compare as written: no case, no extra spaces.
fn plain(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

static NVIDIA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(?:rtx|gtx)\s*(\d{3,4})\b").unwrap());
static RADEON_RX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\brx\s*(\d{3,4})\b").unwrap());
static RADEON_M: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bradeon\s*(\d{3})m\b").unwrap());
static ARC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\barc\s*([ab])(\d{3})\b").unwrap());

/// A graphics card's line, its model number, and how far apart the numbers of two neighbouring
/// models in that line are: RTX 5060 and 5070 are one step apart, and so are RX 7600 and 7700.
fn gpu_model(name: &str) -> Option<(String, u32, u32)> {
    let num = |c: &regex_lite::Captures, i: usize| c[i].parse::<u32>().ok();
    if let Some(n) = NVIDIA.captures(name).and_then(|c| num(&c, 1)) {
        return Some(("nvidia".into(), n, 10));
    }
    if let Some(n) = RADEON_RX.captures(name).and_then(|c| num(&c, 1)) {
        let step = if n >= 1000 { 100 } else { 10 };
        return Some(("radeon-rx".into(), n, step));
    }
    if let Some(n) = RADEON_M.captures(name).and_then(|c| num(&c, 1)) {
        return Some(("radeon-m".into(), n, 20));
    }
    let c = ARC.captures(name)?;
    let n = num(&c, 2)?;
    Some((format!("arc-{}", c[1].to_lowercase()), n, 20))
}

fn gpu_closeness(mine: &str, theirs: &str) -> u32 {
    if mine.trim().is_empty() || theirs.trim().is_empty() {
        return 0;
    }
    // A Ti or a Super is the same card for this: "RTX 4060 Ti" is a 4060.
    let (a, b) = (gpu_model(mine), gpu_model(theirs));
    if let (Some((line_a, n_a, step)), Some((line_b, n_b, _))) = (&a, &b) {
        if line_a != line_b {
            return 0;
        }
        if n_a == n_b {
            return GPU_SAME;
        }
        return if n_a.abs_diff(*n_b) <= *step { GPU_NEAR } else { 0 };
    }
    // Cards without a model number to compare (a Steam Deck, a Mac, integrated graphics): the same
    // name, or nothing.
    if plain(mine) == plain(theirs) {
        GPU_SAME
    } else {
        0
    }
}

static RYZEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bryzen\s*(\d)\s+(?:pro\s+)?(\d)\d{3}").unwrap());
static CORE_I: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bi([3579])-(\d{4,5})").unwrap());
static CORE_ULTRA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bultra\s*([579])\s*(\d)\d{2}").unwrap());

/// A processor's class and generation: "Ryzen 7 5700X" and "Ryzen 7 5800X3D" are both a Ryzen 7 of
/// the 5000s; "Core i5-12400F" is an i5 of the 12th.
fn cpu_kind(name: &str) -> Option<(String, String)> {
    if let Some(c) = RYZEN.captures(name) {
        return Some((format!("ryzen-{}", &c[1]), c[2].to_string()));
    }
    if let Some(c) = CORE_I.captures(name) {
        let num = &c[2];
        // Four digits are the 2nd to 9th generation (9700K), five the 10th and later (12400F).
        let gen = if num.len() == 4 { &num[..1] } else { &num[..2] };
        return Some((format!("core-i{}", &c[1]), gen.to_string()));
    }
    let c = CORE_ULTRA.captures(name)?;
    Some((format!("core-ultra-{}", &c[1]), c[2].to_string()))
}

fn cpu_closeness(mine: &str, theirs: &str) -> u32 {
    if mine.trim().is_empty() || theirs.trim().is_empty() {
        return 0;
    }
    if plain(mine) == plain(theirs) {
        return CPU_SAME;
    }
    match (cpu_kind(mine), cpu_kind(theirs)) {
        (Some(a), Some(b)) if a == b => CPU_NEAR,
        _ => 0,
    }
}

/// About as much memory: within a quarter (Windows says 15 GB where another PC says 16).
fn ram_closeness(mine: u32, theirs: u32) -> u32 {
    if mine == 0 || theirs == 0 {
        return 0;
    }
    let near = mine.abs_diff(theirs) * 4 <= mine.max(theirs);
    if near {
        RAM_NEAR
    } else {
        0
    }
}

/// How like this PC a review's PC is: 0 when its graphics card isn't the same or a neighbour.
fn closeness(me: &Pc, my_sys: &str, review: &Value) -> u32 {
    let them = review_pc(review);
    let gpu = gpu_closeness(&me.gpu, &them.gpu);
    if gpu == 0 {
        return 0;
    }
    let cpu = cpu_closeness(&me.cpu, &them.cpu);
    // Built-in graphics without a model number ("Radeon Graphics", "UHD Graphics") name many chips
    // across years, so the same name alone says little: the processor has to match too. A Steam Deck
    // and a Mac still do, since their processors carry the same name as well.
    if gpu_model(&me.gpu).is_none() && cpu == 0 {
        return 0;
    }
    let their_sys = review.get("sys").and_then(Value::as_str).unwrap_or("");
    let sys = if !my_sys.is_empty() && my_sys == their_sys { SYS_SAME } else { 0 };
    gpu + cpu + ram_closeness(me.ram_gb, them.ram_gb) + sys
}

/// A version as players and the site write it, to tell whether two are the same ("v0.1.1" = "0.1.1"),
/// like the page's verNorm.
fn ver_norm(v: &str) -> String {
    let v = v.trim().to_lowercase();
    let v = v.strip_prefix("version").map(str::trim_start).unwrap_or(&v);
    match v.strip_prefix('v') {
        Some(rest) if rest.starts_with(|c: char| c.is_ascii_digit()) => rest.to_string(),
        _ => v.to_string(),
    }
}

/// The systems whose reviews are from the player's own system, as reviews name them. A Steam Deck runs
/// Linux, so the two count as one: how a game runs on one says how it runs on the other.
pub fn own_systems(this_sys: &str) -> Vec<&str> {
    match this_sys {
        "linux" | "deck" => vec!["linux", "deck"],
        other => vec![other],
    }
}

/// Puts the reviews from the player's own system in `reports.own`, which a game's page shows first, and
/// says in `reports.mixed` whether `items` has any from another system. The site sends the newest 60 of
/// the systems it was asked for as `sys_items`. An answer without them (an older copy on disk, or a site
/// that doesn't know the question yet) has only the newest 60 of every system, so they're picked from those.
/// So are they when `sys_items` has none from here: a portable folder used on Windows and on Linux keeps one
/// answer for both, asked for on the other.
pub fn split_own(reports: &mut Value, this_sys: &str) {
    let systems = own_systems(this_sys);
    let is_own = |x: &Value| x.get("sys").and_then(Value::as_str).is_some_and(|s| systems.contains(&s));
    let list = |k: &str| reports.get(k).and_then(Value::as_array);
    let own_in = |k: &str| -> Vec<Value> { list(k).into_iter().flatten().filter(|x| is_own(x)).cloned().collect() };
    let asked = own_in("sys_items");
    let own = if asked.is_empty() { own_in("items") } else { asked };
    let mixed = list("items").is_some_and(|all| !all.iter().all(is_own));
    let Some(o) = reports.as_object_mut() else { return };
    o.remove("sys_items");
    o.insert("own".into(), Value::Array(own));
    o.insert("mixed".into(), Value::Bool(mixed));
}

/// Reviews from PCs like this one (`this_pc` as usage::specs_line writes it, `this_sys` as reviews
/// name the system) go to the top of `reports.items` and `reports.own`, closest first, and are marked
/// `like_this_pc`.
/// Only reviews of the version out now (`reports.latest.version`, the one the score uses) move up:
/// an old version's review from a PC like this one shouldn't push the current version's reviews off
/// the card. Equally close ones, and all the others, keep the order the site sent them in (newest first).
pub fn put_first(reports: &mut Value, this_pc: &str, this_sys: &str) {
    let me = read_line(this_pc);
    if me.gpu.is_empty() {
        return;
    }
    let latest = reports.pointer("/latest/version").and_then(Value::as_str).map(ver_norm).filter(|v| !v.is_empty());
    let current = |x: &Value| latest.as_ref().is_none_or(|l| ver_norm(x.get("version").and_then(Value::as_str).unwrap_or("")) == *l);
    let score = |x: &Value| if current(x) { closeness(&me, this_sys, x) } else { 0 };
    for list in ["items", "own"] {
        if let Some(reviews) = reports.get_mut(list).and_then(Value::as_array_mut) {
            closest_first(reviews, score);
        }
    }
}

/// Sorts reviews by their score, highest first, and marks the ones that have one.
fn closest_first(reviews: &mut Vec<Value>, score: impl Fn(&Value) -> u32) {
    let mut ranked: Vec<(u32, Value)> = reviews.drain(..).map(|x| (score(&x), x)).collect();
    // A stable sort: reviews that score the same keep their place among each other.
    ranked.sort_by_key(|r| std::cmp::Reverse(r.0));
    for (score, mut x) in ranked {
        if score > 0 {
            if let Some(o) = x.as_object_mut() {
                o.insert("like_this_pc".into(), Value::Bool(true));
            }
        }
        reviews.push(x);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const MINE: &str = "Windows 11 24H2 · Ryzen 7 5700X · RTX 5060 (driver 32.0.15.7680) · 16 GB";

    fn review(n: u32, specs: &str) -> Value {
        json!({ "n": n, "verdict": "runs", "sys": "windows", "specs": specs })
    }

    fn order(v: &Value) -> Vec<u64> {
        v["items"].as_array().unwrap().iter().map(|x| x["n"].as_u64().unwrap()).collect()
    }

    #[test]
    fn the_line_a_review_carries_is_read_part_by_part() {
        let pc = read_line("Windows 11 Pro 26H2 (26300) · Ryzen 9 9950X3D · RTX 5090 (driver 32.0.16.2124) · 62 GB");
        assert_eq!(pc, Pc { cpu: "Ryzen 9 9950X3D".into(), gpu: "RTX 5090".into(), ram_gb: 62 });
    }

    #[test]
    fn a_line_with_parts_missing_is_still_read() {
        let pc = read_line("Windows 10 · Core i7-9700K");
        assert_eq!(pc, Pc { cpu: "Core i7-9700K".into(), gpu: String::new(), ram_gb: 0 });
    }

    #[test]
    fn a_mac_names_its_graphics_after_its_chip() {
        let pc = read_line("macOS 15.1 · Apple M2 Pro · Apple M2 Pro · 16 GB");
        assert_eq!(pc, Pc { cpu: "Apple M2 Pro".into(), gpu: "Apple M2 Pro".into(), ram_gb: 16 });
    }

    #[test]
    fn a_processor_that_names_its_graphics_stays_the_processor() {
        let pc = read_line("Windows 11 · Ryzen 7 7840HS w/ Radeon 780M Graphics · Radeon 780M Graphics · 32 GB");
        assert_eq!(pc, Pc { cpu: "Ryzen 7 7840HS w/ Radeon 780M Graphics".into(), gpu: "Radeon 780M Graphics".into(), ram_gb: 32 });
    }

    #[test]
    fn a_steam_deck_line_is_read() {
        let pc = read_line("SteamOS 3.7.13 · Custom APU 0405 · Custom GPU 0405 · 15 GB");
        assert_eq!(pc, Pc { cpu: "Custom APU 0405".into(), gpu: "Custom GPU 0405".into(), ram_gb: 15 });
    }

    #[test]
    fn an_older_review_with_its_pc_in_parts_is_read() {
        let pc = review_pc(&json!({ "pc": { "gpu": "RTX 3070", "cpu": "Ryzen 5 3600", "ram": 16, "os": "Windows 10" } }));
        assert_eq!(pc, Pc { cpu: "Ryzen 5 3600".into(), gpu: "RTX 3070".into(), ram_gb: 16 });
    }

    #[test]
    fn the_same_graphics_card_is_the_closest() {
        assert_eq!(gpu_closeness("RTX 5060", "RTX 5060"), GPU_SAME);
        assert_eq!(gpu_closeness("RTX 4060", "GeForce RTX 4060 Ti"), GPU_SAME);
    }

    #[test]
    fn the_card_just_above_or_below_is_near() {
        assert_eq!(gpu_closeness("RTX 5060", "RTX 5070"), GPU_NEAR);
        assert_eq!(gpu_closeness("RX 7600", "Radeon RX 7700 XT"), GPU_NEAR);
        assert_eq!(gpu_closeness("RX 9070 XT", "RX 9060 XT"), GPU_NEAR);
        assert_eq!(gpu_closeness("Arc A770", "Arc A750"), GPU_NEAR);
    }

    #[test]
    fn a_card_far_above_or_another_generation_is_not_like_it() {
        assert_eq!(gpu_closeness("RTX 5060", "RTX 5090"), 0);
        assert_eq!(gpu_closeness("RTX 5060", "RTX 4060"), 0);
        assert_eq!(gpu_closeness("RTX 5060", "RX 7600"), 0);
    }

    #[test]
    fn a_card_without_a_model_number_matches_only_by_name() {
        assert_eq!(gpu_closeness("Custom GPU 0405", "custom gpu  0405"), GPU_SAME);
        assert_eq!(gpu_closeness("Apple M2 Pro", "Apple M3"), 0);
        assert_eq!(gpu_closeness("", ""), 0);
    }

    #[test]
    fn processors_of_the_same_class_and_generation_are_near() {
        assert_eq!(cpu_closeness("Ryzen 7 5700X", "Ryzen 7 5700X"), CPU_SAME);
        assert_eq!(cpu_closeness("Ryzen 7 5700X", "Ryzen 7 5800X3D"), CPU_NEAR);
        assert_eq!(cpu_closeness("Ryzen 7 5700X", "Ryzen 5 5600X"), 0);
        assert_eq!(cpu_closeness("Core i5-12400F", "Core i5-12600K"), CPU_NEAR);
        assert_eq!(cpu_closeness("Core i7-9700K", "Core i7-12700K"), 0);
        assert_eq!(cpu_closeness("Core Ultra 7 155H", "Core Ultra 7 165H"), CPU_NEAR);
    }

    #[test]
    fn about_as_much_memory_is_near() {
        assert_eq!(ram_closeness(16, 15), RAM_NEAR);
        assert_eq!(ram_closeness(16, 32), 0);
        assert_eq!(ram_closeness(0, 16), 0);
    }

    fn from(n: u32, sys: &str) -> Value {
        json!({ "n": n, "sys": sys })
    }

    fn own(reports: &Value) -> Vec<u64> {
        reports["own"].as_array().unwrap().iter().map(|x| x["n"].as_u64().unwrap()).collect()
    }

    #[test]
    fn a_players_own_system_has_its_own_list() {
        let mut reps = json!({ "items": [from(1, "windows"), from(2, "macos"), from(3, "windows")] });
        split_own(&mut reps, "windows");
        assert_eq!(own(&reps), [1, 3]);
        assert_eq!(order(&reps), [1, 2, 3]);
        assert_eq!(reps["mixed"], json!(true));
    }

    #[test]
    fn linux_and_the_steam_deck_are_one_system() {
        for this_sys in ["linux", "deck"] {
            let mut reps = json!({ "items": [from(1, "deck"), from(2, "windows"), from(3, "linux")] });
            split_own(&mut reps, this_sys);
            assert_eq!(own(&reps), [1, 3], "{this_sys}");
        }
    }

    #[test]
    fn a_windows_build_through_proton_is_a_review_from_linux() {
        let mut reps = json!({ "items": [json!({ "n": 1, "sys": "linux", "proton": true })] });
        split_own(&mut reps, "linux");
        assert_eq!(own(&reps), [1]);
    }

    #[test]
    fn an_answer_kept_for_another_system_still_gives_the_own_reviews() {
        let mut reps = json!({ "items": [from(1, "windows"), from(2, "linux")], "sys_items": [from(1, "windows")] });
        split_own(&mut reps, "linux");
        assert_eq!(own(&reps), [2]);
    }

    #[test]
    fn reviews_all_from_the_own_system_are_not_mixed() {
        let mut reps = json!({ "items": [from(1, "deck"), from(2, "linux")] });
        split_own(&mut reps, "linux");
        assert_eq!(reps["mixed"], json!(false));
    }

    #[test]
    fn a_review_without_a_system_is_nobodys_own() {
        let mut reps = json!({ "items": [json!({ "n": 1 }), from(2, "")] });
        split_own(&mut reps, "windows");
        assert!(own(&reps).is_empty());
        assert_eq!(reps["mixed"], json!(true));
    }

    #[test]
    fn the_sites_own_list_for_the_system_is_used_when_it_sends_one() {
        let mut reps = json!({ "items": [from(1, "windows"), from(2, "linux")], "sys_items": [from(2, "linux"), from(9, "deck")] });
        split_own(&mut reps, "linux");
        assert_eq!(own(&reps), [2, 9]);
        assert_eq!(order(&reps), [1, 2]);
        assert!(reps.get("sys_items").is_none());
    }

    #[test]
    fn a_pc_like_this_one_comes_first_in_the_own_list_too() {
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), review(2, "Windows 11 · RTX 5060")] });
        split_own(&mut reps, "windows");
        put_first(&mut reps, MINE, "windows");
        assert_eq!(own(&reps), [2, 1]);
        assert_eq!(reps["own"][0]["like_this_pc"], json!(true));
    }

    #[test]
    fn reviews_from_pcs_like_this_one_come_first_closest_first() {
        let mut reps = json!({ "items": [
            review(1, "Windows 11 · Ryzen 9 9950X3D · RTX 5090 · 64 GB"),
            review(2, "Windows 11 · Ryzen 5 3600 · RTX 5070 · 32 GB"),
            review(3, "Windows 10 · Ryzen 7 5700X · RTX 5060 · 16 GB"),
            review(4, "Windows 11 · Core i5-12400F · RX 7600 · 16 GB"),
        ] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(order(&reps), [3, 2, 1, 4]);
    }

    #[test]
    fn equally_close_reviews_keep_the_newest_first() {
        let mut reps = json!({ "items": [
            review(1, "Windows 11 · Ryzen 5 3600 · RTX 5070 · 32 GB"),
            review(2, "Windows 11 · RTX 5090"),
            review(3, "Windows 11 · Ryzen 5 3600 · RTX 5070 · 32 GB"),
            review(4, "Windows 11 · RX 7600"),
        ] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(order(&reps), [1, 3, 2, 4]);
    }

    #[test]
    fn only_reviews_from_pcs_like_this_one_are_marked() {
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), review(2, "Windows 11 · RTX 5060")] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(reps["items"][0]["like_this_pc"], json!(true));
        assert!(reps["items"][1].get("like_this_pc").is_none());
    }

    #[test]
    fn the_same_system_counts_too() {
        let mut reps = json!({ "items": [
            json!({ "n": 1, "sys": "linux", "specs": "Fedora 41 · RTX 5060" }),
            json!({ "n": 2, "sys": "windows", "specs": "Windows 11 · RTX 5060" }),
        ] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(order(&reps), [2, 1]);
    }

    #[test]
    fn generic_built_in_graphics_match_only_with_a_matching_processor() {
        let mut reps = json!({ "items": [
            review(1, "Windows 11 · Ryzen 3 3250U · Radeon Graphics · 8 GB"),
            review(2, "Windows 11 · Ryzen 7 5700U · Radeon Graphics · 16 GB"),
        ] });
        put_first(&mut reps, "Windows 11 · Ryzen 7 5825U · Radeon Graphics · 16 GB", "windows");
        assert_eq!(order(&reps), [2, 1]);
        assert_eq!(reps["items"][0]["like_this_pc"], json!(true));
        assert!(reps["items"][1].get("like_this_pc").is_none());
    }

    #[test]
    fn a_steam_deck_and_a_mac_still_match_their_own() {
        let deck = "SteamOS 3.7.13 · Custom APU 0405 · Custom GPU 0405 · 15 GB";
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), json!({ "n": 2, "sys": "linux", "specs": deck })] });
        put_first(&mut reps, deck, "linux");
        assert_eq!(order(&reps), [2, 1]);
        let mac = "macOS 15.1 · Apple M2 Pro · Apple M2 Pro · 16 GB";
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), json!({ "n": 2, "sys": "mac", "specs": mac })] });
        put_first(&mut reps, mac, "mac");
        assert_eq!(order(&reps), [2, 1]);
    }

    #[test]
    fn a_matching_review_of_an_older_version_stays_below_a_newer_one() {
        let ver = |n: u32, v: &str, specs: &str| json!({ "n": n, "verdict": "runs", "sys": "windows", "version": v, "specs": specs });
        let mut reps = json!({ "latest": { "version": "v1.2" }, "items": [
            ver(1, "1.2", "Windows 11 · RTX 5090"),
            ver(2, "1.1", "Windows 11 · Ryzen 7 5700X · RTX 5060 · 16 GB"),
            ver(3, "v1.2", "Windows 11 · RTX 5070"),
        ] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(order(&reps), [3, 1, 2]);
        assert!(reps["items"][2].get("like_this_pc").is_none());
    }

    #[test]
    fn without_a_latest_version_every_matching_review_moves_up() {
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), json!({ "n": 2, "version": "1.1", "specs": "Windows 11 · RTX 5060" })] });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(order(&reps), [2, 1]);
    }

    #[test]
    fn versions_are_compared_as_the_page_does() {
        assert_eq!(ver_norm(" V1.2 "), "1.2");
        assert_eq!(ver_norm("Version 0.1.1"), "0.1.1");
        assert_eq!(ver_norm("vulkan"), "vulkan");
    }

    #[test]
    fn without_this_pcs_graphics_card_the_order_stays() {
        let mut reps = json!({ "items": [review(1, "Windows 11 · RTX 5090"), review(2, "Windows 11 · RTX 5060")] });
        put_first(&mut reps, "Windows 11 · Ryzen 7 5700X · 16 GB", "windows");
        assert_eq!(order(&reps), [1, 2]);
        assert!(reps["items"][1].get("like_this_pc").is_none());
    }

    #[test]
    fn an_answer_without_reviews_is_left_alone() {
        let mut reps = json!({ "counts": {}, "error": true });
        put_first(&mut reps, MINE, "windows");
        assert_eq!(reps, json!({ "counts": {}, "error": true }));
    }
}
