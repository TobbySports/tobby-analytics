//! Cuanto mide la cancha de cada video. Se mide una vez, con un recorrido previo por todo el
//! partido, y lo usan todos sus clips.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tracking_engine::calibration::{
    FieldDetector, FootballFieldGeometry, SurveyVideo, survey_pitch,
};
use tracking_engine::player_tracking::video::probe_seconds;

use crate::services::{ffmpeg, file_system::write_text_file};

const FILE_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PitchSizeSource {
    /// Del recorrido previo.
    Survey,
    /// La puso el usuario.
    Manual,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PitchSizeFile {
    pub version: u32,
    pub length_m: f64,
    pub width_m: f64,
    pub source: PitchSizeSource,
    /// Si el recorrido vio con claridad el largo y el ancho. Lo que no, queda como se indico.
    #[serde(default)]
    pub seen: [bool; 2],
}

/// Las medidas guardadas de un video.
pub fn read(path: &Path) -> Option<PitchSizeFile> {
    let file: PitchSizeFile = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let valid = FootballFieldGeometry::new(file.length_m, file.width_m).is_ok();
    (file.version == FILE_VERSION && valid).then_some(file)
}

pub fn write(path: &Path, file: &PitchSizeFile) -> Result<(), String> {
    let text = serde_json::to_string(file).map_err(|error| error.to_string())?;
    write_text_file(path.to_string_lossy().into_owned(), text)
}

/// Recorre el video para medir su cancha. `usual`: las medidas que valen mientras no se vean otras.
/// `notice` recibe cuantos momentos se miraron y de cuantos, y devuelve `false` para dejarlo.
pub fn survey(
    video: &Path,
    (width, height): (usize, usize),
    usual: &FootballFieldGeometry,
    detector: &mut FieldDetector,
    notice: impl FnMut(usize, usize) -> bool,
) -> Result<PitchSizeFile, String> {
    let seconds =
        probe_seconds(ffmpeg::command("ffprobe"), video).map_err(|error| error.to_string())?;
    let ffmpeg = || ffmpeg::background_command("ffmpeg");
    let source = SurveyVideo { ffmpeg: &ffmpeg, path: video, width, height, seconds };
    let measure = survey_pitch(&source, usual, detector, notice);
    let field = usual.dimensions();
    let usual = [field.length_m, field.width_m];
    log::info!("recorrido previo de la cancha: {measure:.2?}");
    let [length_m, width_m] = measure.map_or(usual, |measure| measure.chosen(usual));
    Ok(PitchSizeFile {
        version: FILE_VERSION,
        length_m,
        width_m,
        source: PitchSizeSource::Survey,
        seen: measure.map_or([false; 2], |measure| measure.is_sure()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guarda_las_medidas_y_no_se_fia_de_un_archivo_danado() {
        let folder = std::env::temp_dir().join(format!("tobby-medidas-{}", std::process::id()));
        let path = folder.join("tracking").join("video.medidas.json");
        assert_eq!(read(&path), None);
        let file = PitchSizeFile {
            version: FILE_VERSION,
            length_m: 105.0,
            width_m: 70.9,
            source: PitchSizeSource::Survey,
            seen: [true, true],
        };
        write(&path, &file).unwrap();
        assert_eq!(read(&path), Some(file));
        // Como lo escribe la ventana cuando las pone el usuario.
        let manual = r#"{"version":1,"lengthM":101.5,"widthM":71,"source":"manual"}"#;
        std::fs::write(&path, manual).unwrap();
        let manual = read(&path).unwrap();
        assert_eq!((manual.length_m, manual.width_m), (101.5, 71.0));
        assert_eq!(manual.source, PitchSizeSource::Manual);
        for broken in [
            r#"{"version":1,"lengthM":105"#,
            r#"{"version":1,"lengthM":20,"widthM":71,"source":"manual"}"#,
            r#"{"version":9,"lengthM":105,"widthM":71,"source":"manual"}"#,
        ] {
            std::fs::write(&path, broken).unwrap();
            assert_eq!(read(&path), None);
        }
        std::fs::remove_dir_all(folder).unwrap();
    }
}
