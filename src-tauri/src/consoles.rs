//! The consoles the launcher knows, by the catalog's id (`origin`): one row for each, with all the
//! core keeps about it. The window has their names and colours (`CONSOLES` in ui/app.js), and a test
//! below holds the two to the same ids.

pub struct Console {
    pub id: &'static str,
    /// The folder Make Console Folders makes for it, with the name ES-DE and EmuDeck use, or "".
    pub folder: &'static str,
    /// Its games come on cartridges (or as cartridge files): a disc image is never one of them.
    pub cartridge: bool,
    /// The words a project uses for it (ghinfo::console_of).
    pub words: &'static [&'static str],
    /// LaunchBox's names for it (its Platforms.xml).
    pub launchbox: &'static [&'static str],
}

const CART: bool = true;
const DISC: bool = false;

const fn row(id: &'static str, folder: &'static str, cartridge: bool, words: &'static [&'static str], launchbox: &'static [&'static str]) -> Console {
    Console { id, folder, cartridge, words, launchbox }
}

/// Where two consoles' words start at the same spot, the first in this list wins: "Xbox Series X"
/// isn't the original Xbox, nor "Game Boy Color" the Game Boy, nor "PlayStation 2" the first one.
pub const CONSOLES: &[Console] = &[
    row("n64", "n64", CART, &["nintendo 64", "n64"], &["Nintendo 64"]),
    row("atari2600", "atari2600", CART, &["atari 2600", "atari2600", "atari vcs", "atari vcs 2600", "vcs", "2600"], &["Atari 2600"]),
    row("x360", "xbox360", DISC, &["xbox 360", "xbox360", "x360"], &["Microsoft Xbox 360"]),
    row("xseries", "", DISC, &["xbox series x|s", "xbox series x/s", "xbox series x", "xbox series s", "xbox series", "series x|s"], &["Microsoft Xbox Series X/S"]),
    row("xone", "", DISC, &["xbox one"], &["Microsoft Xbox One"]),
    row("xbox", "xbox", DISC, &["original xbox", "xbox"], &["Microsoft Xbox"]),
    row("ps5", "ps5", DISC, &["playstation 5", "ps5"], &["Sony Playstation 5"]),
    row("ps4", "ps4", DISC, &["playstation 4", "ps4"], &["Sony Playstation 4"]),
    row("ps3", "ps3", DISC, &["playstation 3", "ps3"], &["Sony Playstation 3"]),
    row("ps2", "ps2", DISC, &["playstation 2", "ps2"], &["Sony Playstation 2"]),
    row("vita", "", DISC, &["playstation vita", "ps vita", "psvita"], &["Sony Playstation Vita"]),
    row("psp", "psp", DISC, &["playstation portable", "psp"], &["Sony PSP"]),
    row("ps1", "psx", DISC, &["playstation 1", "playstation one", "psx", "ps1", "playstation"], &["Sony Playstation"]),
    row("wiiu", "wiiu", DISC, &["wii u", "wiiu"], &["Nintendo Wii U"]),
    row("wii", "wii", DISC, &["wii"], &["Nintendo Wii"]),
    row("gc", "gc", DISC, &["gamecube", "game cube", "ngc"], &["Nintendo GameCube"]),
    row("switch2", "switch2", CART, &["nintendo switch 2", "switch 2", "switch2"], &["Nintendo Switch 2"]),
    row("switch", "switch", CART, &["nintendo switch", "switch"], &["Nintendo Switch"]),
    row("3ds", "n3ds", CART, &["nintendo 3ds", "3ds"], &["Nintendo 3DS"]),
    row("ds", "nds", CART, &["nintendo ds", "nds"], &["Nintendo DS"]),
    row("vb", "virtualboy", CART, &["virtual boy", "virtualboy"], &["Nintendo Virtual Boy"]),
    row("gba", "gba", CART, &["game boy advance", "gameboy advance", "gba"], &["Nintendo Game Boy Advance"]),
    row("gbc", "gbc", CART, &["game boy color", "gameboy color", "gbc"], &["Nintendo Game Boy Color"]),
    row("gb", "gb", CART, &["game boy", "gameboy"], &["Nintendo Game Boy"]),
    row("snes", "snes", CART, &["super nintendo", "super nes", "snes", "super famicom"], &["Super Nintendo Entertainment System"]),
    row("nes", "nes", CART, &["nintendo entertainment system", "famicom", "nes"], &["Nintendo Entertainment System", "Nintendo Famicom Disk System"]),
    row("s32x", "sega32x", CART, &["sega 32x", "genesis 32x", "mega drive 32x"], &["Sega 32X", "Sega CD 32X"]),
    row("genesis", "genesis", CART, &["mega drive", "megadrive", "genesis"], &["Sega Genesis", "Sega CD"]),
    row("gg", "gamegear", CART, &["game gear", "gamegear"], &["Sega Game Gear"]),
    row("sms", "mastersystem", CART, &["sega master system"], &["Sega Master System"]),
    row("saturn", "saturn", DISC, &["sega saturn", "saturn"], &["Sega Saturn"]),
    row("dc", "dreamcast", DISC, &["dreamcast"], &["Sega Dreamcast"]),
    row("pce", "", DISC, &["turbografx 16", "turbografx cd", "turbografx", "pc engine", "pcengine"], &["NEC TurboGrafx-16", "NEC TurboGrafx-CD"]),
    row("amiga", "amiga", CART, &["amiga"], &["Commodore Amiga", "Commodore Amiga CD32"]),
    row("cdi", "", DISC, &["philips cd-i", "philips cd i"], &["Philips CD-i"]),
    // No words: "arcade" is as often a kind of game ("an arcade racer").
    row("arcade", "arcade", DISC, &[], &["Arcade"]),
    // Phone games: only words about where the game came from, since a PC port often has an Android build too.
    row("mobile", "", DISC, &["j2me", "java me", "nokia", "n gage", "iphone game", "ipad version", "ios game", "ios version", "android game", "android version", "phone game", "mobile game"], &["Android", "Apple iOS", "Nokia N-Gage"]),
    row("pc", "", DISC, &["ms-dos", "dos game", "windows game"], &["Windows", "MS-DOS"]),
];

/// One console by its id.
pub fn console(id: &str) -> Option<&'static Console> {
    CONSOLES.iter().find(|c| c.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_knows_the_same_consoles() {
        let app = include_str!("../../ui/app.js");
        let table = app.split_once("const CONSOLES = {").unwrap().1.split_once("\n};").unwrap().0;
        let mut window: Vec<&str> = table.lines().filter_map(|l| l.trim().split_once(": [")).map(|(id, _)| id.trim_matches('\'')).filter(|id| *id != "other").collect();
        let mut core: Vec<&str> = CONSOLES.iter().map(|c| c.id).collect();
        window.sort();
        core.sort();
        assert_eq!(window, core);
    }
}
