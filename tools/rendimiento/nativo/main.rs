// Banco VP9 IVF con reloj de milisegundos y poses calculadas por cuadro.
use std::{
    env,
    ffi::c_void,
    fs::File,
    io::{BufReader, Read},
    os::windows::ffi::OsStrExt,
};
extern "C" {
    fn open_video(path: *const u16, grass: *const f32) -> *mut c_void;
    fn packet(v: *mut c_void, b: *const u8, n: u32, pts: u64, pose: *const u8) -> i32;
    fn close_video(v: *mut c_void) -> i32;
}
/// Bytes de cada cuadro de poses.bin y del recorte del césped (ver amf.cpp).
const POSE: usize = 144 * 4;
const GRASS: usize = 260;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 7 {
        return Err("entrada.ivf poses.bin salida.h264 inicio_ms cuadros cesped.bin".into());
    }
    let mut f = BufReader::new(File::open(&args[1])?);
    let poses = std::fs::read(&args[2])?;
    let path: Vec<u16> = args[3].encode_wide().chain(Some(0)).collect();
    let start: u64 = args[4].to_str().unwrap().parse()?;
    let n: usize = args[5].to_str().unwrap().parse()?;
    let grass: Vec<f32> = std::fs::read(&args[6])?
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    let mut h = [0; 32];
    f.read_exact(&mut h)?;
    if &h[..4] != b"DKIF"
        || &h[8..12] != b"VP90"
        || h[12..24] != [0, 5, 208, 2, 232, 3, 0, 0, 1, 0, 0, 0]
        || n == 0
        || n > poses.len() / POSE
        || grass.len() != GRASS
    {
        return Err("Formato inesperado".into());
    }
    let v = unsafe { open_video(path.as_ptr(), grass.as_ptr()) };
    if v.is_null() {
        return Err("No inició AMF".into());
    }
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut i = 0;
        let mut buf = vec![];
        while i < n {
            let mut hdr = [0; 12];
            f.read_exact(&mut hdr)?;
            let size = u32::from_le_bytes(hdr[..4].try_into()?);
            let pts = u64::from_le_bytes(hdr[4..].try_into()?);
            if size == 0 || size > 16_777_216 {
                return Err("Paquete inválido".into());
            }
            buf.resize(size as usize, 0);
            f.read_exact(&mut buf)?;
            let pose = if pts < start {
                std::ptr::null()
            } else {
                if pts != start + i as u64 * 20 {
                    return Err(format!("PTS inesperado {pts} en {i}").into());
                }
                let p = poses[POSE * i..].as_ptr();
                i += 1;
                p
            };
            if unsafe { packet(v, buf.as_ptr(), size, pts, pose) } != 0 {
                return Err(format!("Fallo en {pts}").into());
            }
        }
        Ok(())
    })();
    let failed = unsafe { close_video(v) };
    result?;
    if failed != 0 {
        return Err("Salida incompleta".into());
    }
    println!("{n} cuadros");
    Ok(())
}
