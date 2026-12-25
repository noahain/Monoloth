use base64::Engine as _;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::tasks::workspace_key;

const MAX_BOARDS_PER_WORKSPACE: usize = 500;
const MAX_ELEMENTS: usize = 10_000;
const MAX_POINTS: usize = 10_000;
const MAX_ASSETS: usize = 500;
const MAX_NAME_CHARS: usize = 120;
const MAX_TEXT_CHARS: usize = 20_000;
const MAX_COORD: f64 = 1_000_000.0;
pub const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;
const MAX_IMAGE_PIXELS: u64 = 50_000_000;

const ELEMENT_TYPES: [&str; 10] = [
    "rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text", "sticky", "image", "frame",
];
const COLORS: [&str; 11] = [
    "ink", "muted", "accent", "red", "orange", "yellow", "green", "blue", "violet", "pink", "none",
];
const FILL_STYLES: [&str; 4] = ["hachure", "cross-hatch", "solid", "none"];
const STROKE_STYLES: [&str; 3] = ["solid", "dashed", "dotted"];
const ARROWHEADS: [&str; 3] = ["arrow", "triangle", "none"];
const FONT_FAMILIES: [&str; 3] = ["hand", "sans", "mono"];
const TEXT_ALIGNS: [&str; 3] = ["left", "center", "right"];

static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn store_version() -> u32 {
    1
}

fn default_zoom() -> f64 {
    1.0
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn random_u32() -> u32 {
    rand::random::<u32>()
}

fn new_board_id() -> String {
    format!("wb{:08x}{:08x}", random_u32(), random_u32())
}

fn new_asset_id() -> String {
    format!("as{:08x}{:08x}", random_u32(), random_u32())
}

fn new_element_id() -> String {
    format!("el{:08x}", random_u32())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardSummary {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub revision: u64,
    pub element_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardAsset {
    pub id: String,
    pub mime_type: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub size: u64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardAppState {
    #[serde(default)]
    pub scroll_x: f64,
    #[serde(default)]
    pub scroll_y: f64,
    #[serde(default = "default_zoom")]
    pub zoom: f64,
}

impl Default for WhiteboardAppState {
    fn default() -> Self {
        Self {
            scroll_x: 0.0,
            scroll_y: 0.0,
            zoom: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardDocument {
    #[serde(default = "store_version")]
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub revision: u64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub elements: Vec<Value>,
    #[serde(default)]
    pub assets: Vec<WhiteboardAsset>,
    #[serde(default)]
    pub app_state: WhiteboardAppState,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WhiteboardCommit {
    pub upsert: Vec<Value>,
    pub delete: Vec<String>,
    pub app_state: Option<WhiteboardAppState>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardAssetData {
    pub mime_type: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardElementResult {
    pub elements: Vec<Value>,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardDeleteResult {
    pub deleted: usize,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoardEntry {
    id: String,
    name: String,
    created_at: i64,
    updated_at: i64,
    revision: u64,
    element_count: usize,
}

impl BoardEntry {
    fn from_document(document: &WhiteboardDocument) -> Self {
        Self {
            id: document.id.clone(),
            name: document.name.clone(),
            created_at: document.created_at,
            updated_at: document.updated_at,
            revision: document.revision,
            element_count: document.elements.len(),
        }
    }

    fn to_summary(&self) -> WhiteboardSummary {
        WhiteboardSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            created_at: self.created_at,
            updated_at: self.updated_at,
            revision: self.revision,
            element_count: self.element_count,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct LibraryFile {
    #[serde(default = "store_version")]
    version: u32,
    #[serde(default)]
    workspaces: HashMap<String, Vec<BoardEntry>>,
}

impl Default for LibraryFile {
    fn default() -> Self {
        Self {
            version: store_version(),
            workspaces: HashMap::new(),
        }
    }
}

fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Cannot create whiteboard storage folder: {}", error))?;
    }
    let file_name = path.file_name().and_then(|name| name.to_str()).unwrap_or("whiteboard");
    let suffix = format!("{}-{}", std::process::id(), TEMP_COUNTER.fetch_add(1, Ordering::SeqCst));
    let temp = path.with_file_name(format!(".{}.{}.tmp", file_name, suffix));
    let backup = path.with_file_name(format!(".{}.{}.bak", file_name, suffix));
    fs::write(&temp, bytes).map_err(|error| format!("Cannot write whiteboard storage: {}", error))?;
    let had_old = path.exists();
    if had_old {
        if let Err(error) = fs::rename(path, &backup) {
            let _ = fs::remove_file(&temp);
            return Err(format!("Cannot update whiteboard storage: {}", error));
        }
    }
    if let Err(error) = fs::rename(&temp, path) {
        let _ = fs::remove_file(&temp);
        if had_old {
            let _ = fs::rename(&backup, path);
        }
        return Err(format!("Cannot update whiteboard storage: {}", error));
    }
    if had_old {
        let _ = fs::remove_file(&backup);
    }
    Ok(())
}

fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|error| format!("Cannot encode whiteboard storage: {}", error))?;
    atomic_write_bytes(path, &bytes)
}

fn validate_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("Board name cannot be empty".into());
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(format!("Board name must be at most {} characters", MAX_NAME_CHARS));
    }
    Ok(name.to_string())
}

fn encode_asset(bytes: &[u8]) -> Result<(String, String, &'static str, u32, u32), String> {
    if bytes.is_empty() {
        return Err("Image file is empty".into());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!("Image must be at most {} MB", MAX_IMAGE_BYTES / (1024 * 1024)));
    }
    let format = image::guess_format(bytes).map_err(|_| "Unsupported image format. Use PNG, JPEG, WebP, or GIF.".to_string())?;
    let (mime, ext) = match format {
        image::ImageFormat::Png => ("image/png", "png"),
        image::ImageFormat::Jpeg => ("image/jpeg", "jpg"),
        image::ImageFormat::WebP => ("image/webp", "webp"),
        image::ImageFormat::Gif => ("image/gif", "gif"),
        _ => return Err("Unsupported image format. Use PNG, JPEG, WebP, or GIF.".into()),
    };
    let decoded = image::load_from_memory(bytes).map_err(|error| format!("Could not decode image: {}", error))?;
    let width = decoded.width();
    let height = decoded.height();
    if width == 0 || height == 0 {
        return Err("Image has invalid dimensions".into());
    }
    if (width as u64) * (height as u64) > MAX_IMAGE_PIXELS {
        return Err("Image is too large (maximum 50 megapixels)".into());
    }
    Ok((mime.to_string(), ext.to_string(), ext, width, height))
}

fn ext_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "bin",
    }
}

fn clamp_app_state(mut state: WhiteboardAppState) -> Result<WhiteboardAppState, String> {
    for value in [state.scroll_x, state.scroll_y, state.zoom] {
        if !value.is_finite() || value.abs() > MAX_COORD * 10.0 {
            return Err("Invalid whiteboard view state".into());
        }
    }
    state.zoom = state.zoom.clamp(0.1, 8.0);
    Ok(state)
}

fn allowed(value: &str, allowed: &[&str], label: &str) -> Result<String, String> {
    if allowed.iter().any(|entry| *entry == value) {
        Ok(value.to_string())
    } else {
        Err(format!("Invalid {}: {}", label, value))
    }
}

fn number_field(map: &Map<String, Value>, key: &str) -> Result<Option<f64>, String> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(number)) => number
            .as_f64()
            .filter(|value| value.is_finite())
            .map(Some)
            .ok_or_else(|| format!("{} must be a finite number", key)),
        _ => Err(format!("{} must be a number", key)),
    }
}

fn string_field(map: &Map<String, Value>, key: &str) -> Result<Option<String>, String> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.clone())),
        _ => Err(format!("{} must be a string", key)),
    }
}

fn element_type(value: &Value) -> Option<&str> {
    value.get("type").and_then(Value::as_str)
}

fn existing_id(element: &Value) -> Option<&str> {
    element.get("id").and_then(Value::as_str)
}

fn json_number(value: f64) -> Value {
    serde_json::Number::from_f64(value).map(Value::Number).unwrap_or(Value::Null)
}

fn estimate_text_dimensions(text: &str, font_size: f64) -> (f64, f64) {
    let lines: Vec<&str> = text.split('\n').collect();
    let longest = lines.iter().map(|line| line.chars().count()).max().unwrap_or(0) as f64;
    let width = (longest * font_size * 0.6).max(font_size).ceil();
    let height = ((lines.len().max(1) as f64) * font_size * 1.25).ceil();
    (width, height)
}

fn default_element_map(kind: &str) -> Map<String, Value> {
    let mut map = Map::new();
    map.insert("type".into(), Value::String(kind.to_string()));
    map.insert("x".into(), json_number(0.0));
    map.insert("y".into(), json_number(0.0));
    let (width, height) = match kind {
        "text" => (80.0, 25.0),
        "sticky" => (180.0, 120.0),
        "frame" => (480.0, 320.0),
        "line" | "arrow" => (1.0, 1.0),
        _ => (120.0, 80.0),
    };
    map.insert("width".into(), json_number(width));
    map.insert("height".into(), json_number(height));
    map.insert("angle".into(), json_number(0.0));
    map.insert("strokeColor".into(), Value::String("ink".into()));
    map.insert(
        "backgroundColor".into(),
        Value::String(if kind == "sticky" { "yellow".into() } else { "none".into() }),
    );
    map.insert(
        "fillStyle".into(),
        Value::String(if kind == "sticky" { "solid".into() } else { "hachure".into() }),
    );
    map.insert("strokeWidth".into(), json_number(2.0));
    map.insert("strokeStyle".into(), Value::String("solid".into()));
    map.insert("roughness".into(), json_number(1.0));
    map.insert("opacity".into(), json_number(100.0));
    match kind {
        "text" => {
            map.insert("text".into(), Value::String(String::new()));
            map.insert("fontFamily".into(), Value::String("sans".into()));
            map.insert("fontSize".into(), json_number(20.0));
            map.insert("textAlign".into(), Value::String("left".into()));
        }
        "sticky" => {
            map.insert("text".into(), Value::String(String::new()));
            map.insert("fontFamily".into(), Value::String("sans".into()));
            map.insert("fontSize".into(), json_number(20.0));
            map.insert("textAlign".into(), Value::String("left".into()));
        }
        "frame" => {
            map.insert("name".into(), Value::String("Frame".into()));
        }
        "line" => {
            map.insert("arrowhead".into(), Value::String("none".into()));
        }
        "arrow" => {
            map.insert("arrowhead".into(), Value::String("arrow".into()));
        }
        _ => {}
    }
    map
}

fn normalize_points(raw: &Value) -> Result<Vec<(f64, f64)>, String> {
    let entries = raw.as_array().ok_or_else(|| "points must be an array".to_string())?;
    if entries.is_empty() || entries.len() > MAX_POINTS {
        return Err(format!("points must contain 1 to {} entries", MAX_POINTS));
    }
    let mut points = Vec::with_capacity(entries.len());
    for entry in entries {
        let object = entry.as_object().ok_or_else(|| "each point must be an object".to_string())?;
        let x = number_field(object, "x")?.ok_or_else(|| "point x is required".to_string())?;
        let y = number_field(object, "y")?.ok_or_else(|| "point y is required".to_string())?;
        if x.abs() > MAX_COORD || y.abs() > MAX_COORD {
            return Err("point coordinates are out of range".into());
        }
        points.push((x, y));
    }
    Ok(points)
}

fn validate_frame_refs(
    value: Option<&Value>,
    frame_ids: &[String],
) -> Result<Option<String>, String> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(id)) => {
            if valid_id(id) && frame_ids.iter().any(|frame| frame == id) {
                Ok(Some(id.clone()))
            } else {
                Err("frameId must reference an existing frame".into())
            }
        }
        Some(_) => Err("frameId must be a string".into()),
    }
}

pub fn normalize_element(
    raw: &Value,
    existing: Option<&Value>,
    board: &WhiteboardDocument,
    frame_ids: &[String],
    now: i64,
) -> Result<Value, String> {
    let raw_map = raw.as_object().ok_or_else(|| "Element must be an object".to_string())?;
    let existing_map = existing.and_then(Value::as_object);
    let kind = match string_field(raw_map, "type")? {
        Some(value) => allowed(&value, &ELEMENT_TYPES, "element type")?,
        None => match existing_map.and_then(|map| map.get("type")).and_then(Value::as_str) {
            Some(value) => value.to_string(),
            None => return Err("Element type is required".into()),
        },
    };
    if let Some(previous) = existing_map.and_then(|map| map.get("type")).and_then(Value::as_str) {
        if previous != kind {
            return Err("Element type cannot be changed".into());
        }
    }
    let mut map = match existing_map {
        Some(existing) => existing.clone(),
        None => default_element_map(&kind),
    };
    const ALLOWED_KEYS: [&str; 27] = [
        "id", "type", "x", "y", "width", "height", "angle", "strokeColor", "backgroundColor", "fillStyle",
        "strokeWidth", "strokeStyle", "roughness", "opacity", "seed", "version", "versionNonce", "updatedAt",
        "frameId", "points", "arrowhead", "text", "fontFamily", "fontSize", "textAlign", "containerId",
        "assetId",
    ];
    const EXTRA_KEYS: [&str; 3] = ["naturalWidth", "naturalHeight", "name"];
    for (key, value) in raw_map {
        if !ALLOWED_KEYS.contains(&key.as_str()) && !EXTRA_KEYS.contains(&key.as_str()) {
            return Err(format!("Unknown element field: {}", key));
        }
        if value.is_null() {
            map.remove(key);
        } else {
            map.insert(key.clone(), value.clone());
        }
    }
    map.insert("type".into(), Value::String(kind.clone()));

    let previous_id = existing.and_then(|element| existing_id(element)).map(str::to_string);
    let id = match string_field(raw_map, "id")? {
        Some(value) => {
            if !valid_id(&value) {
                return Err("Element id is invalid".into());
            }
            if previous_id.as_deref().is_some_and(|previous| previous != value.as_str()) {
                return Err("Element id cannot be changed".into());
            }
            value
        }
        None => match previous_id.clone() {
            Some(value) => value,
            None => {
                let mut candidate = new_element_id();
                while board.elements.iter().any(|element| existing_id(element) == Some(candidate.as_str())) {
                    candidate = new_element_id();
                }
                candidate
            }
        },
    };
    map.insert("id".into(), Value::String(id.clone()));

    let mut x = number_field(raw_map, "x")?.or_else(|| existing_map.and_then(|m| m.get("x")).and_then(Value::as_f64)).unwrap_or(0.0);
    let mut y = number_field(raw_map, "y")?.or_else(|| existing_map.and_then(|m| m.get("y")).and_then(Value::as_f64)).unwrap_or(0.0);
    let mut width = number_field(raw_map, "width")?.or_else(|| existing_map.and_then(|m| m.get("width")).and_then(Value::as_f64)).unwrap_or(120.0);
    let mut height = number_field(raw_map, "height")?.or_else(|| existing_map.and_then(|m| m.get("height")).and_then(Value::as_f64)).unwrap_or(80.0);
    let angle = number_field(raw_map, "angle")?.or_else(|| existing_map.and_then(|m| m.get("angle")).and_then(Value::as_f64)).unwrap_or(0.0);
    if angle != 0.0 {
        return Err("Rotation is not supported".into());
    }
    if width < 0.0 {
        x += width;
        width = -width;
    }
    if height < 0.0 {
        y += height;
        height = -height;
    }
    if !x.is_finite() || !y.is_finite() || x.abs() > MAX_COORD || y.abs() > MAX_COORD {
        return Err("Element position is out of range".into());
    }

    match kind.as_str() {
        "text" | "sticky" => {
            let text = string_field(raw_map, "text")?
                .or_else(|| existing_map.and_then(|m| m.get("text")).and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            if text.chars().count() > MAX_TEXT_CHARS {
                return Err(format!("Text must be at most {} characters", MAX_TEXT_CHARS));
            }
            let font_family = match string_field(raw_map, "fontFamily")?
                .or_else(|| existing_map.and_then(|m| m.get("fontFamily")).and_then(Value::as_str).map(str::to_string))
            {
                Some(value) => allowed(&value, &FONT_FAMILIES, "fontFamily")?,
                None => "sans".to_string(),
            };
            let font_size = number_field(raw_map, "fontSize")?
                .or_else(|| existing_map.and_then(|m| m.get("fontSize")).and_then(Value::as_f64))
                .unwrap_or(20.0);
            if !(8.0..=200.0).contains(&font_size) {
                return Err("fontSize must be between 8 and 200".into());
            }
            let text_align = match string_field(raw_map, "textAlign")?
                .or_else(|| existing_map.and_then(|m| m.get("textAlign")).and_then(Value::as_str).map(str::to_string))
            {
                Some(value) => allowed(&value, &TEXT_ALIGNS, "textAlign")?,
                None => "left".to_string(),
            };
            if kind == "text" && raw_map.get("width").is_none() && existing_map.is_none() {
                let (estimated_width, estimated_height) = estimate_text_dimensions(&text, font_size);
                width = estimated_width;
                height = estimated_height;
            }
            if kind == "sticky" && raw_map.get("width").is_none() && existing_map.is_none() {
                width = 180.0;
                height = 120.0;
            }
            map.insert("text".into(), Value::String(text));
            map.insert("fontFamily".into(), Value::String(font_family));
            map.insert("fontSize".into(), json_number(font_size));
            map.insert("textAlign".into(), Value::String(text_align));
            if kind == "text" {
                if let Some(container) = string_field(raw_map, "containerId")?
                    .or_else(|| existing_map.and_then(|m| m.get("containerId")).and_then(Value::as_str).map(str::to_string))
                {
                    if !valid_id(&container) {
                        return Err("containerId is invalid".into());
                    }
                    map.insert("containerId".into(), Value::String(container));
                }
            }
        }
        "line" | "arrow" | "freedraw" => {
            let points_value = raw_map
                .get("points")
                .or_else(|| existing_map.and_then(|m| m.get("points")))
                .ok_or_else(|| "points are required".to_string())?;
            let points = normalize_points(points_value)?;
            if kind != "freedraw" && points.len() < 2 {
                return Err("Line and arrow elements need at least two points".into());
            }
            let min_x = points.iter().map(|point| point.0).fold(f64::INFINITY, f64::min);
            let min_y = points.iter().map(|point| point.1).fold(f64::INFINITY, f64::min);
            let max_x = points.iter().map(|point| point.0).fold(f64::NEG_INFINITY, f64::max);
            let max_y = points.iter().map(|point| point.1).fold(f64::NEG_INFINITY, f64::max);
            x += min_x;
            y += min_y;
            width = (max_x - min_x).max(1.0);
            height = (max_y - min_y).max(1.0);
            if x.abs() > MAX_COORD || y.abs() > MAX_COORD {
                return Err("Element position is out of range".into());
            }
            let relative: Vec<Value> = points
                .iter()
                .map(|(px, py)| json!({ "x": px - min_x, "y": py - min_y }))
                .collect();
            map.insert("points".into(), Value::Array(relative));
            if kind != "freedraw" {
                let arrowhead = match string_field(raw_map, "arrowhead")?
                    .or_else(|| existing_map.and_then(|m| m.get("arrowhead")).and_then(Value::as_str).map(str::to_string))
                {
                    Some(value) => allowed(&value, &ARROWHEADS, "arrowhead")?,
                    None => if kind == "arrow" { "arrow".to_string() } else { "none".to_string() },
                };
                map.insert("arrowhead".into(), Value::String(arrowhead));
            }
        }
        "image" => {
            let asset_id = string_field(raw_map, "assetId")?
                .or_else(|| existing_map.and_then(|m| m.get("assetId")).and_then(Value::as_str).map(str::to_string))
                .ok_or_else(|| "Image elements require an assetId".to_string())?;
            let asset = board
                .assets
                .iter()
                .find(|entry| entry.id == asset_id)
                .ok_or_else(|| "Image asset does not exist on this board".to_string())?;
            let natural_width = number_field(raw_map, "naturalWidth")?
                .or_else(|| existing_map.and_then(|m| m.get("naturalWidth")).and_then(Value::as_f64))
                .unwrap_or(asset.width as f64);
            let natural_height = number_field(raw_map, "naturalHeight")?
                .or_else(|| existing_map.and_then(|m| m.get("naturalHeight")).and_then(Value::as_f64))
                .unwrap_or(asset.height as f64);
            if natural_width <= 0.0 || natural_height <= 0.0 || natural_width > MAX_COORD || natural_height > MAX_COORD {
                return Err("Image dimensions are invalid".into());
            }
            if raw_map.get("width").is_none() && existing_map.is_none() {
                let scale = (480.0 / natural_width.max(natural_height)).min(1.0);
                width = (natural_width * scale).max(1.0);
                height = (natural_height * scale).max(1.0);
            }
            map.insert("assetId".into(), Value::String(asset_id));
            map.insert("naturalWidth".into(), json_number(natural_width));
            map.insert("naturalHeight".into(), json_number(natural_height));
        }
        "frame" => {
            let name = match string_field(raw_map, "name")?
                .or_else(|| existing_map.and_then(|m| m.get("name")).and_then(Value::as_str).map(str::to_string))
            {
                Some(value) => validate_name(&value)?,
                None => "Frame".to_string(),
            };
            map.insert("name".into(), Value::String(name));
        }
        _ => {}
    }

    if !(1.0..=MAX_COORD).contains(&width) || !(1.0..=MAX_COORD).contains(&height) {
        return Err("Element size is out of range".into());
    }
    map.insert("x".into(), json_number(x));
    map.insert("y".into(), json_number(y));
    map.insert("width".into(), json_number(width));
    map.insert("height".into(), json_number(height));
    map.insert("angle".into(), json_number(0.0));

    let stroke_color = match string_field(raw_map, "strokeColor")?
        .or_else(|| existing_map.and_then(|m| m.get("strokeColor")).and_then(Value::as_str).map(str::to_string))
    {
        Some(value) => allowed(&value, &COLORS, "strokeColor")?,
        None => "ink".to_string(),
    };
    let background_color = match string_field(raw_map, "backgroundColor")?
        .or_else(|| existing_map.and_then(|m| m.get("backgroundColor")).and_then(Value::as_str).map(str::to_string))
    {
        Some(value) => allowed(&value, &COLORS, "backgroundColor")?,
        None => if kind == "sticky" { "yellow".to_string() } else { "none".to_string() },
    };
    let fill_style = match string_field(raw_map, "fillStyle")?
        .or_else(|| existing_map.and_then(|m| m.get("fillStyle")).and_then(Value::as_str).map(str::to_string))
    {
        Some(value) => allowed(&value, &FILL_STYLES, "fillStyle")?,
        None => if kind == "sticky" { "solid".to_string() } else { "hachure".to_string() },
    };
    let stroke_width = number_field(raw_map, "strokeWidth")?
        .or_else(|| existing_map.and_then(|m| m.get("strokeWidth")).and_then(Value::as_f64))
        .unwrap_or(2.0);
    if !(1.0..=4.0).contains(&stroke_width) {
        return Err("strokeWidth must be between 1 and 4".into());
    }
    let stroke_style = match string_field(raw_map, "strokeStyle")?
        .or_else(|| existing_map.and_then(|m| m.get("strokeStyle")).and_then(Value::as_str).map(str::to_string))
    {
        Some(value) => allowed(&value, &STROKE_STYLES, "strokeStyle")?,
        None => "solid".to_string(),
    };
    let roughness = number_field(raw_map, "roughness")?
        .or_else(|| existing_map.and_then(|m| m.get("roughness")).and_then(Value::as_f64))
        .unwrap_or(1.0);
    if !(0.0..=2.0).contains(&roughness) {
        return Err("roughness must be between 0 and 2".into());
    }
    let opacity = number_field(raw_map, "opacity")?
        .or_else(|| existing_map.and_then(|m| m.get("opacity")).and_then(Value::as_f64))
        .unwrap_or(100.0);
    if !(0.0..=100.0).contains(&opacity) {
        return Err("opacity must be between 0 and 100".into());
    }
    map.insert("strokeColor".into(), Value::String(stroke_color));
    map.insert("backgroundColor".into(), Value::String(background_color));
    map.insert("fillStyle".into(), Value::String(fill_style));
    map.insert("strokeWidth".into(), json_number(stroke_width));
    map.insert("strokeStyle".into(), Value::String(stroke_style));
    map.insert("roughness".into(), json_number(roughness));
    map.insert("opacity".into(), json_number(opacity));

    let seed = number_field(raw_map, "seed")?
        .map(|value| value as u32)
        .filter(|value| *value != 0)
        .or_else(|| existing_map.and_then(|m| m.get("seed")).and_then(Value::as_u64).map(|value| value as u32))
        .filter(|value| *value != 0)
        .unwrap_or_else(|| random_u32().max(1));
    map.insert("seed".into(), json!(seed));

    let previous_version = existing_map.and_then(|m| m.get("version")).and_then(Value::as_u64).unwrap_or(0);
    let raw_version = raw_map.get("version").and_then(Value::as_u64).unwrap_or(1);
    let version = if existing_map.is_some() {
        previous_version.max(raw_version).max(previous_version + 1)
    } else {
        raw_version.max(1)
    };
    map.insert("version".into(), json!(version));
    let nonce = existing_map
        .and_then(|m| m.get("versionNonce"))
        .and_then(Value::as_u64)
        .map(|value| value as u32)
        .filter(|_| raw_map.get("versionNonce").is_none())
        .unwrap_or_else(random_u32);
    map.insert("versionNonce".into(), json!(nonce));
    let updated_at = raw_map.get("updatedAt").and_then(Value::as_i64).filter(|value| *value > 0).unwrap_or(now);
    map.insert("updatedAt".into(), json!(updated_at));

    let frame_ref = validate_frame_refs(raw_map.get("frameId").or_else(|| existing_map.and_then(|m| m.get("frameId"))), frame_ids)?;
    match frame_ref {
        Some(frame_id) if kind != "frame" => {
            map.insert("frameId".into(), Value::String(frame_id));
        }
        _ => {
            map.remove("frameId");
        }
    }
    for key in ["containerId", "assetId", "naturalWidth", "naturalHeight", "name", "arrowhead", "points", "text", "fontFamily", "fontSize", "textAlign"] {
        if map.get(key).is_some_and(Value::is_null) {
            map.remove(key);
        }
    }
    Ok(Value::Object(map))
}

fn normalize_board_state(doc: &mut WhiteboardDocument) -> Result<(), String> {
    doc.app_state = clamp_app_state(doc.app_state.clone())?;
    Ok(())
}

pub struct WhiteboardsStore {
    root: PathBuf,
    lock: Mutex<()>,
}

impl WhiteboardsStore {
    pub fn new() -> Self {
        Self::with_root(crate::config::config_dir().join("whiteboards"))
    }

    pub fn with_root(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    fn library_path(&self) -> PathBuf {
        self.root.join("library.json")
    }

    fn board_path(&self, board_id: &str) -> PathBuf {
        self.root.join("boards").join(format!("{}.json", board_id))
    }

    fn assets_dir(&self, board_id: &str) -> PathBuf {
        self.root.join("assets").join(board_id)
    }

    fn asset_path(&self, board_id: &str, asset_id: &str, mime_type: &str) -> PathBuf {
        self.assets_dir(board_id).join(format!("{}.{}", asset_id, ext_for_mime(mime_type)))
    }

    fn corrupt_error(&self, path: &Path, error: impl std::fmt::Display) -> String {
        format!("Whiteboard storage is corrupt ({}): {}", path.display(), error)
    }

    fn load_library(&self) -> Result<LibraryFile, String> {
        let path = self.library_path();
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<LibraryFile>(&bytes).map_err(|error| self.corrupt_error(&path, error)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(LibraryFile::default()),
            Err(error) => Err(format!("Cannot read whiteboard library ({}): {}", path.display(), error)),
        }
    }

    fn save_library(&self, library: &LibraryFile) -> Result<(), String> {
        atomic_write_json(&self.library_path(), library)
    }

    fn load_document(&self, board_id: &str) -> Result<WhiteboardDocument, String> {
        let path = self.board_path(board_id);
        match fs::read(&path) {
            Ok(bytes) => {
                let doc = serde_json::from_slice::<WhiteboardDocument>(&bytes).map_err(|error| self.corrupt_error(&path, error))?;
                Ok(doc)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(format!("Whiteboard not found: {}", board_id)),
            Err(error) => Err(format!("Cannot read whiteboard ({}): {}", path.display(), error)),
        }
    }

    fn save_document(&self, document: &WhiteboardDocument) -> Result<(), String> {
        atomic_write_json(&self.board_path(&document.id), document)
    }

    fn find_entry<'a>(&self, library: &'a LibraryFile, workspace: &str, board_id: &str) -> Result<&'a BoardEntry, String> {
        let key = workspace_key(workspace);
        let entries = library.workspaces.get(&key).ok_or_else(|| format!("Whiteboard not found: {}", board_id))?;
        entries.iter().find(|entry| entry.id == board_id).ok_or_else(|| format!("Whiteboard not found: {}", board_id))
    }

    fn sync_entry(library: &mut LibraryFile, workspace: &str, document: &WhiteboardDocument) {
        let key = workspace_key(workspace);
        let entries = library.workspaces.entry(key).or_default();
        if let Some(entry) = entries.iter_mut().find(|entry| entry.id == document.id) {
            *entry = BoardEntry::from_document(document);
        }
    }

    fn default_board_name(entries: &[BoardEntry]) -> String {
        let base = "Untitled board";
        if !entries.iter().any(|entry| entry.name == base) {
            return base.to_string();
        }
        let mut number = 2usize;
        loop {
            let candidate = format!("{} {}", base, number);
            if !entries.iter().any(|entry| entry.name == candidate) {
                return candidate;
            }
            number += 1;
        }
    }

    fn copy_name(entries: &[BoardEntry], original: &str) -> String {
        let base = format!("{} copy", original);
        if !entries.iter().any(|entry| entry.name == base) {
            return base;
        }
        let mut number = 2usize;
        loop {
            let candidate = format!("{} copy {}", original, number);
            if !entries.iter().any(|entry| entry.name == candidate) {
                return candidate;
            }
            number += 1;
        }
    }

    pub fn list(&self, workspace: &str) -> Result<Vec<WhiteboardSummary>, String> {
        let _guard = self.lock.lock();
        let library = self.load_library()?;
        let mut summaries: Vec<WhiteboardSummary> = library
            .workspaces
            .get(&workspace_key(workspace))
            .map(|entries| entries.iter().map(BoardEntry::to_summary).collect())
            .unwrap_or_default();
        summaries.sort_by(|left, right| right.updated_at.cmp(&left.updated_at).then_with(|| left.id.cmp(&right.id)));
        Ok(summaries)
    }

    pub fn get(&self, workspace: &str, board_id: &str) -> Result<WhiteboardDocument, String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        Ok(document)
    }

    pub fn create(&self, workspace: &str, name: Option<&str>) -> Result<WhiteboardDocument, String> {
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        let key = workspace_key(workspace);
        let entries = library.workspaces.entry(key.clone()).or_default();
        if entries.len() >= MAX_BOARDS_PER_WORKSPACE {
            return Err(format!("A workspace can have at most {} whiteboards", MAX_BOARDS_PER_WORKSPACE));
        }
        let name = match name {
            Some(value) => validate_name(value)?,
            None => Self::default_board_name(entries),
        };
        let now = now_ms();
        let mut id = new_board_id();
        while entries.iter().any(|entry| entry.id == id) || self.board_path(&id).exists() {
            id = new_board_id();
        }
        let document = WhiteboardDocument {
            version: store_version(),
            id: id.clone(),
            name,
            revision: 1,
            created_at: now,
            updated_at: now,
            elements: Vec::new(),
            assets: Vec::new(),
            app_state: WhiteboardAppState::default(),
        };
        self.save_document(&document)?;
        entries.push(BoardEntry::from_document(&document));
        self.save_library(&library)?;
        Ok(document)
    }

    pub fn rename(&self, workspace: &str, board_id: &str, name: &str) -> Result<WhiteboardSummary, String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let name = validate_name(name)?;
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        document.name = name;
        document.revision += 1;
        document.updated_at = now_ms();
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok(BoardEntry::from_document(&document).to_summary())
    }

    pub fn duplicate(&self, workspace: &str, board_id: &str) -> Result<WhiteboardDocument, String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let original = self.load_document(board_id)?;
        let key = workspace_key(workspace);
        let entries = library.workspaces.entry(key).or_default();
        if entries.len() >= MAX_BOARDS_PER_WORKSPACE {
            return Err(format!("A workspace can have at most {} whiteboards", MAX_BOARDS_PER_WORKSPACE));
        }
        let name = Self::copy_name(entries, &original.name);
        let mut id = new_board_id();
        while entries.iter().any(|entry| entry.id == id) || self.board_path(&id).exists() {
            id = new_board_id();
        }
        let now = now_ms();
        let mut document = original.clone();
        document.id = id.clone();
        document.name = name;
        document.revision = 1;
        document.created_at = now;
        document.updated_at = now;
        self.save_document(&document)?;
        let source_dir = self.assets_dir(board_id);
        if source_dir.exists() {
            let target_dir = self.assets_dir(&id);
            fs::create_dir_all(&target_dir).map_err(|error| format!("Cannot create whiteboard assets folder: {}", error))?;
            let entries = fs::read_dir(&source_dir).map_err(|error| format!("Cannot read whiteboard assets: {}", error))?;
            for entry in entries {
                let entry = entry.map_err(|error| format!("Cannot read whiteboard assets: {}", error))?;
                let path = entry.path();
                if path.is_file() {
                    let target = target_dir.join(entry.file_name());
                    fs::copy(&path, &target).map_err(|error| format!("Cannot copy whiteboard asset: {}", error))?;
                }
            }
        }
        entries.push(BoardEntry::from_document(&document));
        self.save_library(&library)?;
        Ok(document)
    }

    pub fn delete(&self, workspace: &str, board_id: &str) -> Result<(), String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let key = workspace_key(workspace);
        if let Some(entries) = library.workspaces.get_mut(&key) {
            entries.retain(|entry| entry.id != board_id);
        }
        let path = self.board_path(board_id);
        if path.exists() {
            fs::remove_file(&path).map_err(|error| format!("Cannot delete whiteboard file: {}", error))?;
        }
        let assets = self.assets_dir(board_id);
        if assets.exists() {
            fs::remove_dir_all(&assets).map_err(|error| format!("Cannot delete whiteboard assets: {}", error))?;
        }
        self.save_library(&library)
    }

    fn frame_ids(document: &WhiteboardDocument, raw_upserts: &[Value]) -> Vec<String> {
        let mut ids: Vec<String> = document
            .elements
            .iter()
            .filter(|element| element_type(element) == Some("frame"))
            .filter_map(|element| existing_id(element))
            .map(str::to_string)
            .collect();
        for raw in raw_upserts {
            if element_type(raw) == Some("frame") {
                if let Some(id) = existing_id(raw) {
                    if valid_id(id) && !ids.iter().any(|entry| entry == id) {
                        ids.push(id.to_string());
                    }
                }
            }
        }
        ids
    }

    pub fn commit(&self, workspace: &str, board_id: &str, commit: &WhiteboardCommit) -> Result<WhiteboardDocument, String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        let now = now_ms();
        let frame_ids = Self::frame_ids(&document, &commit.upsert);
        let mut seen: Vec<String> = Vec::new();
        let mut normalized_upserts: Vec<Value> = Vec::with_capacity(commit.upsert.len());
        for raw in &commit.upsert {
            let raw_id = existing_id(raw).map(str::to_string);
            if let Some(id) = &raw_id {
                if seen.iter().any(|entry| entry == id) {
                    return Err(format!("Duplicate element id in batch: {}", id));
                }
                seen.push(id.clone());
            }
            let existing = raw_id
                .as_deref()
                .and_then(|id| document.elements.iter().find(|element| existing_id(element) == Some(id)));
            let normalized = normalize_element(raw, existing, &document, &frame_ids, now)?;
            normalized_upserts.push(normalized);
        }
        let before = document.elements.len();
        if !commit.delete.is_empty() {
            let delete_ids: Vec<&str> = commit.delete.iter().map(String::as_str).collect();
            document.elements.retain(|element| !existing_id(element).is_some_and(|id| delete_ids.contains(&id)));
        }
        let new_after_delete = before.saturating_sub(document.elements.len());
        let added = normalized_upserts
            .iter()
            .filter(|element| {
                let id = existing_id(element);
                !document.elements.iter().any(|current| existing_id(current) == id)
            })
            .count();
        if document.elements.len() + added > MAX_ELEMENTS {
            return Err(format!("A whiteboard can have at most {} elements", MAX_ELEMENTS));
        }
        for element in normalized_upserts {
            let id = existing_id(&element).map(str::to_string);
            if let Some(index) = document.elements.iter().position(|current| existing_id(current) == id.as_deref()) {
                document.elements[index] = element;
            } else {
                document.elements.push(element);
            }
        }
        if let Some(app_state) = &commit.app_state {
            document.app_state = clamp_app_state(app_state.clone())?;
        }
        let has_element_ops = !commit.upsert.is_empty() || !commit.delete.is_empty();
        if has_element_ops {
            document.updated_at = now;
        } else if new_after_delete > 0 {
            document.updated_at = now;
        }
        document.revision += 1;
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok(document)
    }

    pub fn import_asset_bytes(
        &self,
        workspace: &str,
        board_id: &str,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<(WhiteboardDocument, WhiteboardAsset), String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let (mime_type, _extension, _ext, width, height) = encode_asset(bytes)?;
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        if document.assets.len() >= MAX_ASSETS {
            return Err(format!("A whiteboard can have at most {} images", MAX_ASSETS));
        }
        let mut id = new_asset_id();
        while document.assets.iter().any(|asset| asset.id == id) {
            id = new_asset_id();
        }
        let now = now_ms();
        let asset = WhiteboardAsset {
            id: id.clone(),
            mime_type: mime_type.clone(),
            file_name: if file_name.trim().is_empty() { "image".to_string() } else { file_name.trim().chars().take(200).collect() },
            width,
            height,
            size: bytes.len() as u64,
            created_at: now,
        };
        atomic_write_bytes(&self.asset_path(board_id, &asset.id, &mime_type), bytes)?;
        document.assets.push(asset.clone());
        document.revision += 1;
        document.updated_at = now;
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok((document, asset))
    }

    pub fn import_asset_path(
        &self,
        workspace: &str,
        board_id: &str,
        source_path: &str,
    ) -> Result<(WhiteboardDocument, WhiteboardAsset), String> {
        let path = PathBuf::from(source_path);
        let metadata = fs::metadata(&path).map_err(|error| format!("Cannot read image file: {}", error))?;
        if !metadata.is_file() {
            return Err("Image path is not a file".into());
        }
        if metadata.len() as usize > MAX_IMAGE_BYTES {
            return Err(format!("Image must be at most {} MB", MAX_IMAGE_BYTES / (1024 * 1024)));
        }
        let bytes = fs::read(&path).map_err(|error| format!("Cannot read image file: {}", error))?;
        let file_name = path.file_name().and_then(|name| name.to_str()).unwrap_or("image");
        self.import_asset_bytes(workspace, board_id, file_name, &bytes)
    }

    pub fn read_asset(&self, workspace: &str, board_id: &str, asset_id: &str) -> Result<WhiteboardAssetData, String> {
        if !valid_id(board_id) || !valid_id(asset_id) {
            return Err("Whiteboard asset id is invalid".into());
        }
        let _guard = self.lock.lock();
        let library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let document = self.load_document(board_id)?;
        let asset = document
            .assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .ok_or_else(|| format!("Whiteboard asset not found: {}", asset_id))?;
        let bytes = fs::read(self.asset_path(board_id, asset_id, &asset.mime_type))
            .map_err(|error| format!("Cannot read whiteboard asset: {}", error))?;
        Ok(WhiteboardAssetData {
            mime_type: asset.mime_type.clone(),
            data_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        })
    }

    pub fn add_image(
        &self,
        workspace: &str,
        board_id: &str,
        file_name: &str,
        bytes: &[u8],
        x: Option<f64>,
        y: Option<f64>,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Result<(WhiteboardDocument, WhiteboardAsset, Value), String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let (mime_type, _extension, _ext, natural_width, natural_height) = encode_asset(bytes)?;
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        if document.assets.len() >= MAX_ASSETS {
            return Err(format!("A whiteboard can have at most {} images", MAX_ASSETS));
        }
        if document.elements.len() >= MAX_ELEMENTS {
            return Err(format!("A whiteboard can have at most {} elements", MAX_ELEMENTS));
        }
        let mut id = new_asset_id();
        while document.assets.iter().any(|asset| asset.id == id) {
            id = new_asset_id();
        }
        let now = now_ms();
        let asset = WhiteboardAsset {
            id,
            mime_type: mime_type.clone(),
            file_name: if file_name.trim().is_empty() { "image".to_string() } else { file_name.trim().chars().take(200).collect() },
            width: natural_width,
            height: natural_height,
            size: bytes.len() as u64,
            created_at: now,
        };
        let aspect = natural_width as f64 / natural_height.max(1) as f64;
        let fit = (480.0 / (natural_width.max(natural_height) as f64)).min(1.0);
        let default_width = (natural_width as f64 * fit).max(1.0);
        let default_height = (natural_height as f64 * fit).max(1.0);
        let (display_width, display_height) = match (width, height) {
            (Some(width), Some(height)) => (width, height),
            (Some(width), None) => (width, width / aspect),
            (None, Some(height)) => (height * aspect, height),
            (None, None) => (default_width, default_height),
        };
        document.assets.push(asset.clone());
        let raw = json!({
            "type": "image",
            "x": x.unwrap_or(40.0),
            "y": y.unwrap_or(80.0),
            "width": display_width,
            "height": display_height,
            "assetId": asset.id,
            "naturalWidth": natural_width as f64,
            "naturalHeight": natural_height as f64
        });
        let frame_ids = Self::frame_ids(&document, &[]);
        let element = match normalize_element(&raw, None, &document, &frame_ids, now) {
            Ok(element) => element,
            Err(error) => {
                document.assets.pop();
                return Err(error);
            }
        };
        atomic_write_bytes(&self.asset_path(board_id, &asset.id, &mime_type), bytes)?;
        document.elements.push(element.clone());
        document.revision += 1;
        document.updated_at = now;
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok((document, asset, element))
    }

    pub fn snapshot(&self, workspace: &str, board_id: &str, max_dimension: u32) -> Result<crate::whiteboard_snapshot::WhiteboardSnapshot, String> {
        let document = self.get(workspace, board_id)?;
        crate::whiteboard_snapshot::render_document(&document, &self.root, max_dimension)
    }

    pub fn add_elements(&self, workspace: &str, board_id: &str, elements: Vec<Value>) -> Result<WhiteboardElementResult, String> {
        if elements.is_empty() {
            return Err("elements cannot be empty".into());
        }
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        let now = now_ms();
        let frame_ids = Self::frame_ids(&document, &elements);
        let mut normalized = Vec::with_capacity(elements.len());
        let mut seen: Vec<String> = Vec::new();
        for raw in &elements {
            if element_type(raw).is_none() {
                return Err("Each element needs a type".into());
            }
            if element_type(raw) == Some("image") {
                return Err("Use whiteboard_add_image to place images on a whiteboard".into());
            }
            let mut candidate = raw.clone();
            if let Some(map) = candidate.as_object_mut() {
                map.remove("version");
                map.remove("versionNonce");
                map.remove("updatedAt");
            }
            let element = normalize_element(&candidate, None, &document, &frame_ids, now)?;
            let id = existing_id(&element).unwrap_or_default().to_string();
            if seen.iter().any(|entry| entry == &id) {
                return Err(format!("Duplicate element id: {}", id));
            }
            if document.elements.iter().any(|entry| existing_id(entry) == Some(id.as_str())) {
                return Err(format!("Element id already exists: {}", id));
            }
            seen.push(id);
            normalized.push(element);
        }
        if document.elements.len() + normalized.len() > MAX_ELEMENTS {
            return Err(format!("A whiteboard can have at most {} elements", MAX_ELEMENTS));
        }
        document.elements.extend(normalized.iter().cloned());
        document.revision += 1;
        document.updated_at = now;
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok(WhiteboardElementResult {
            elements: normalized,
            revision: document.revision,
        })
    }

    pub fn update_elements(&self, workspace: &str, board_id: &str, patches: Vec<Value>) -> Result<WhiteboardElementResult, String> {
        if patches.is_empty() {
            return Err("patches cannot be empty".into());
        }
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        let now = now_ms();
        let frame_ids = Self::frame_ids(&document, &[]);
        let mut updated: Vec<Value> = Vec::with_capacity(patches.len());
        for patch in &patches {
            let patch_map = patch.as_object().ok_or_else(|| "Each patch must be an object".to_string())?;
            let id = string_field(patch_map, "id")?.ok_or_else(|| "Each patch needs an id".to_string())?;
            let existing = document
                .elements
                .iter()
                .find(|element| existing_id(element) == Some(id.as_str()))
                .ok_or_else(|| format!("Element not found: {}", id))?;
            let mut candidate = patch.clone();
            if let Some(map) = candidate.as_object_mut() {
                map.remove("version");
                map.remove("versionNonce");
                map.remove("updatedAt");
            }
            let normalized = normalize_element(&candidate, Some(existing), &document, &frame_ids, now)?;
            updated.push(normalized);
        }
        for element in &updated {
            let id = existing_id(element).map(str::to_string);
            if let Some(index) = document.elements.iter().position(|current| existing_id(current) == id.as_deref()) {
                document.elements[index] = element.clone();
            }
        }
        document.revision += 1;
        document.updated_at = now;
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok(WhiteboardElementResult {
            elements: updated,
            revision: document.revision,
        })
    }

    pub fn delete_elements(&self, workspace: &str, board_id: &str, element_ids: Vec<String>) -> Result<WhiteboardDeleteResult, String> {
        if !valid_id(board_id) {
            return Err("Whiteboard id is invalid".into());
        }
        let _guard = self.lock.lock();
        let mut library = self.load_library()?;
        self.find_entry(&library, workspace, board_id)?;
        let mut document = self.load_document(board_id)?;
        normalize_board_state(&mut document)?;
        let before = document.elements.len();
        let id_set: Vec<String> = element_ids.into_iter().filter(|id| valid_id(id)).collect();
        document.elements.retain(|element| !existing_id(element).is_some_and(|id| id_set.iter().any(|target| target == id)));
        let deleted = before.saturating_sub(document.elements.len());
        document.revision += 1;
        let now = now_ms();
        if deleted > 0 {
            document.updated_at = now;
        }
        self.save_document(&document)?;
        Self::sync_entry(&mut library, workspace, &document);
        self.save_library(&library)?;
        Ok(WhiteboardDeleteResult {
            deleted,
            revision: document.revision,
        })
    }
}

pub fn write_export_bytes(path: &str, data_base64: &str) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|error| format!("Invalid export data: {}", error))?;
    let path = PathBuf::from(path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|error| format!("Cannot create export folder: {}", error))?;
        }
    }
    fs::write(&path, bytes).map_err(|error| format!("Cannot write export file: {}", error))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (WhiteboardsStore, PathBuf, String) {
        let mut dir = std::env::temp_dir();
        dir.push(format!("monoloth-whiteboards-test-{}-{}", std::process::id(), random_u32()));
        fs::create_dir_all(&dir).unwrap();
        let store = WhiteboardsStore::with_root(dir.clone());
        let workspace = dir.to_string_lossy().to_string();
        (store, dir, workspace)
    }

    fn sample_rect(id: &str) -> Value {
        json!({
            "id": id,
            "type": "rectangle",
            "x": 10.0,
            "y": 20.0,
            "width": 100.0,
            "height": 60.0,
            "strokeColor": "blue",
            "backgroundColor": "none",
            "fillStyle": "hachure",
            "strokeWidth": 2.0,
            "strokeStyle": "solid",
            "roughness": 1.0,
            "opacity": 100.0,
            "seed": 42,
            "version": 1,
            "versionNonce": 7,
            "updatedAt": 1
        })
    }

    fn sample_png() -> Vec<u8> {
        use image::ImageEncoder as _;
        let image = image::RgbaImage::from_pixel(4, 3, image::Rgba([255, 0, 0, 255]));
        let mut cursor = std::io::Cursor::new(Vec::new());
        let encoder = image::codecs::png::PngEncoder::new(&mut cursor);
        encoder.write_image(image.as_raw(), 4, 3, image::ExtendedColorType::Rgba8).unwrap();
        cursor.into_inner()
    }

    #[test]
    fn create_names_boards_and_increments() {
        let (store, dir, workspace) = setup();
        let first = store.create(&workspace, None).unwrap();
        assert_eq!(first.name, "Untitled board");
        let second = store.create(&workspace, None).unwrap();
        assert_eq!(second.name, "Untitled board 2");
        let third = store.create(&workspace, Some("  Plan  ")).unwrap();
        assert_eq!(third.name, "Plan");
        assert_eq!(store.list(&workspace).unwrap().len(), 3);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rename_duplicate_and_delete_manage_files() {
        let (store, dir, workspace) = setup();
        let board = store.create(&workspace, None).unwrap();
        let renamed = store.rename(&workspace, &board.id, "Architecture").unwrap();
        assert_eq!(renamed.name, "Architecture");
        let png = sample_png();
        let (doc, asset) = store.import_asset_bytes(&workspace, &board.id, "shot.png", &png).unwrap();
        assert_eq!(asset.width, 4);
        assert_eq!(doc.assets.len(), 1);
        store.commit(&workspace, &board.id, &WhiteboardCommit { upsert: vec![sample_rect("el1")], ..Default::default() }).unwrap();
        let copy = store.duplicate(&workspace, &board.id).unwrap();
        assert_ne!(copy.id, board.id);
        assert_eq!(copy.name, "Architecture copy");
        assert_eq!(copy.assets.len(), 1);
        assert_eq!(copy.elements.len(), 1);
        assert!(store.assets_dir(&copy.id).join(format!("{}.png", asset.id)).exists());
        store.delete(&workspace, &board.id).unwrap();
        assert!(!store.board_path(&board.id).exists());
        assert!(!store.assets_dir(&board.id).exists());
        assert_eq!(store.list(&workspace).unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn commit_merges_element_ops_and_preserves_other_elements() {
        let (store, dir, workspace) = setup();
        let board = store.create(&workspace, None).unwrap();
        let first = store.commit(&workspace, &board.id, &WhiteboardCommit { upsert: vec![sample_rect("el1")], ..Default::default() }).unwrap();
        assert_eq!(first.elements.len(), 1);
        let second = store.commit(&workspace, &board.id, &WhiteboardCommit { upsert: vec![sample_rect("el2")], ..Default::default() }).unwrap();
        assert_eq!(second.elements.len(), 2);
        assert!(second.revision > first.revision);
        let updated = store.update_elements(&workspace, &board.id, vec![json!({ "id": "el1", "x": 50.0 })]).unwrap();
        assert_eq!(updated.elements.len(), 1);
        let doc = store.get(&workspace, &board.id).unwrap();
        assert_eq!(doc.elements.len(), 2);
        let el1 = doc.elements.iter().find(|element| existing_id(element) == Some("el1")).unwrap();
        assert_eq!(el1.get("x").and_then(Value::as_f64), Some(50.0));
        let removed = store.delete_elements(&workspace, &board.id, vec!["el2".into()]).unwrap();
        assert_eq!(removed.deleted, 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn app_state_only_commit_does_not_reorder_library() {
        let (store, dir, workspace) = setup();
        let first = store.create(&workspace, None).unwrap();
        let second = store.create(&workspace, None).unwrap();
        let before = store.get(&workspace, &first.id).unwrap().updated_at;
        let committed = store
            .commit(
                &workspace,
                &first.id,
                &WhiteboardCommit {
                    app_state: Some(WhiteboardAppState { scroll_x: 10.0, scroll_y: -5.0, zoom: 2.0 }),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(committed.updated_at, before);
        assert_eq!(committed.app_state.zoom, 2.0);
        let listed = store.list(&workspace).unwrap();
        let first_entry = listed.iter().find(|entry| entry.id == first.id).unwrap();
        assert_eq!(first_entry.updated_at, before);
        assert_eq!(first_entry.revision, committed.revision);
        assert_eq!(listed.len(), 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_invalid_elements() {
        let (store, dir, workspace) = setup();
        let board = store.create(&workspace, None).unwrap();
        let mut bad = sample_rect("el1");
        bad["strokeColor"] = json!("neon");
        let error = store.commit(&workspace, &board.id, &WhiteboardCommit { upsert: vec![bad], ..Default::default() }).unwrap_err();
        assert!(error.contains("strokeColor"));
        let frame = store
            .commit(
                &workspace,
                &board.id,
                &WhiteboardCommit {
                    upsert: vec![json!({ "id": "frame1", "type": "frame", "x": 0.0, "y": 0.0, "width": 400.0, "height": 300.0, "name": "Flow" })],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(frame.elements.len(), 1);
        let with_ref = store
            .add_elements(
                &workspace,
                &board.id,
                vec![json!({ "id": "el2", "type": "rectangle", "x": 20.0, "y": 20.0, "width": 50.0, "height": 50.0, "frameId": "frame1" })],
            )
            .unwrap();
        assert_eq!(with_ref.elements[0].get("frameId").and_then(Value::as_str), Some("frame1"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn asset_validation_and_read_roundtrip() {
        let (store, dir, workspace) = setup();
        let board = store.create(&workspace, None).unwrap();
        assert!(store.import_asset_bytes(&workspace, &board.id, "bad.png", b"not an image").is_err());
        let png = sample_png();
        let (_doc, asset) = store.import_asset_bytes(&workspace, &board.id, "shot.png", &png).unwrap();
        let data = store.read_asset(&workspace, &board.id, &asset.id).unwrap();
        assert_eq!(data.mime_type, "image/png");
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(data.data_base64).unwrap(), png);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn corrupt_library_is_reported_and_not_overwritten() {
        let (store, dir, workspace) = setup();
        fs::create_dir_all(&dir).unwrap();
        fs::write(store.library_path(), b"{not json").unwrap();
        let error = store.list(&workspace).unwrap_err();
        assert!(error.contains("corrupt"));
        assert_eq!(fs::read(store.library_path()).unwrap(), b"{not json");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn workspaces_are_isolated() {
        let (store, dir, workspace) = setup();
        let board = store.create(&workspace, None).unwrap();
        assert!(store.get("Z:\\definitely-other-workspace", &board.id).is_err());
        let _ = fs::remove_dir_all(dir);
    }
}
