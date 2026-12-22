//! For the tests: an iPhone app's shared files, a folder on this computer that answers the way an
//! iPhone does over the cable (AFC).

use idevice::afc::AfcClient;
use idevice::Idevice;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};

pub const DOCUMENTS: &str = "/Documents";
const MAGIC: &[u8; 8] = b"CFA6LPAA";
const HEAD: usize = 40;
const STATUS: u64 = 1;
const DATA: u64 = 2;
const OPENED: u64 = 14;
const TOLD: u64 = 19;
const NOT_THERE: u64 = 8;

pub struct Phone {
    root: PathBuf,
    free: u64,
}

impl Phone {
    pub fn new(name: &str, free: u64) -> Self {
        let root = std::env::temp_dir().join(format!("rl-stand-in-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Documents")).unwrap();
        Phone { root, free }
    }

    fn at(&self, path: &str) -> PathBuf {
        self.root.join("Documents").join(path)
    }

    pub fn write(&self, path: &str, text: &str) {
        fs::create_dir_all(self.at(path).parent().unwrap()).unwrap();
        fs::write(self.at(path), text).unwrap();
    }

    pub fn read(&self, path: &str) -> Option<Vec<u8>> {
        fs::read(self.at(path)).ok()
    }

    pub fn names(&self, folder: &str) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.at(folder)).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    /// Its files, as the computer opens them.
    pub fn files(&self) -> AfcClient {
        let (ours, theirs) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve(theirs, self.root.clone(), self.free));
        AfcClient::new(Idevice::new(Box::new(ours), "test"))
    }
}

async fn serve(mut line: DuplexStream, root: PathBuf, free: u64) {
    let mut open: HashMap<u64, File> = HashMap::new();
    let mut head = [0u8; HEAD];
    while line.read_exact(&mut head).await.is_ok() {
        assert_eq!(&head[..8], MAGIC);
        let number = |at: usize| u64::from_le_bytes(head[at..at + 8].try_into().unwrap());
        let (whole, asked, op) = (number(8) as usize, number(16) as usize, number(32));
        let mut args = vec![0; asked - HEAD];
        line.read_exact(&mut args).await.unwrap();
        let mut bytes = vec![0; whole - asked];
        line.read_exact(&mut bytes).await.unwrap();
        let (kind, args, payload) = answer(&root, free, &mut open, op, &args, &bytes);
        let mut said = Vec::from(*MAGIC);
        for n in [(HEAD + args.len() + payload.len()) as u64, (HEAD + args.len()) as u64, number(24), kind] {
            said.extend(n.to_le_bytes());
        }
        said.extend(args);
        said.extend(payload);
        line.write_all(&said).await.unwrap();
    }
}

type Said = (u64, Vec<u8>, Vec<u8>);

fn status(ok: bool) -> Said {
    let code: u64 = if ok { 0 } else { NOT_THERE };
    (STATUS, code.to_le_bytes().to_vec(), vec![])
}

fn answer(root: &Path, free: u64, open: &mut HashMap<u64, File>, op: u64, args: &[u8], bytes: &[u8]) -> Said {
    // Only its Documents are shared: an iPhone refuses every other path.
    let place = |raw: &[u8]| {
        let path = String::from_utf8_lossy(raw).trim_end_matches('\0').to_string();
        assert!(path.starts_with(DOCUMENTS), "{path} isn't shared");
        root.join(&path[1..])
    };
    let handle = || u64::from_le_bytes(args[..8].try_into().unwrap());
    let list = |parts: Vec<String>| (DATA, vec![], parts.iter().flat_map(|p| [p.as_bytes(), b"\0"].concat()).collect());
    match op {
        3 => match fs::read_dir(place(args)) {
            Ok(dir) => list([".".to_string(), "..".to_string()].into_iter().chain(dir.map(|e| e.unwrap().file_name().into_string().unwrap())).collect()),
            Err(_) => status(false),
        },
        8 => {
            let at = place(args);
            status(if at.is_dir() { fs::remove_dir(at).is_ok() } else { fs::remove_file(at).is_ok() })
        }
        9 => status(fs::create_dir(place(args)).is_ok()),
        10 => match fs::metadata(place(args)) {
            Ok(m) => {
                let (size, kind) = (m.len().to_string(), if m.is_dir() { "S_IFDIR" } else { "S_IFREG" });
                let about = ["st_size", &size, "st_ifmt", kind, "st_blocks", "1", "st_nlink", "1", "st_mtime", "0", "st_birthtime", "0"];
                list(about.map(String::from).to_vec())
            }
            Err(_) => status(false),
        },
        11 => list(vec!["FSFreeBytes".into(), free.to_string()]),
        13 => {
            let at = place(&args[8..]);
            let file = if args[0] == 1 { File::open(at) } else { File::create(at) };
            let Ok(file) = file else { return status(false) };
            let id = open.len() as u64 + 1;
            open.insert(id, file);
            (OPENED, id.to_le_bytes().to_vec(), vec![])
        }
        15 => {
            let mut said = vec![];
            open[&handle()].try_clone().unwrap().read_to_end(&mut said).unwrap();
            (DATA, vec![], said)
        }
        16 => status(open.get_mut(&handle()).unwrap().write_all(bytes).is_ok()),
        18 => {
            let at = open.get_mut(&handle()).unwrap().stream_position().unwrap();
            (TOLD, at.to_le_bytes().to_vec(), vec![])
        }
        20 => {
            open.remove(&handle());
            status(true)
        }
        24 => {
            let (from, to) = args.split_at(args.iter().position(|b| *b == 0).unwrap());
            let (from, to) = (place(from), place(&to[1..]));
            status(!to.exists() && fs::rename(from, to).is_ok())
        }
        other => panic!("the stand-in doesn't know {other}"),
    }
}
