use base64::Engine as _;
use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder, Rgba, RgbaImage};
use serde_json::Value;
use std::f64::consts::PI;
use std::fs;
use std::io::Cursor;
use std::path::Path;

use crate::whiteboards::WhiteboardDocument;

pub struct WhiteboardSnapshot {
    pub png_base64: String,
    pub width: u32,
    pub height: u32,
    pub revision: u64,
}

fn field_f64(element: &Value, key: &str, fallback: f64) -> f64 {
    element.get(key).and_then(Value::as_f64).filter(|value| value.is_finite()).unwrap_or(fallback)
}

fn field_str<'a>(element: &'a Value, key: &str, fallback: &'a str) -> &'a str {
    element.get(key).and_then(Value::as_str).unwrap_or(fallback)
}

fn stroke_rgba(slot: &str) -> [u8; 4] {
    match slot {
        "muted" => [150, 150, 150, 255],
        "accent" => [150, 140, 190, 255],
        "red" => [214, 122, 107, 255],
        "orange" => [214, 165, 95, 255],
        "yellow" => [220, 200, 110, 255],
        "green" => [143, 174, 139, 255],
        "blue" => [134, 162, 189, 255],
        "violet" => [170, 150, 200, 255],
        "pink" => [214, 130, 170, 255],
        "none" => [0, 0, 0, 0],
        _ => [238, 238, 236, 255],
    }
}

fn fill_rgba(slot: &str, alpha: f64) -> [u8; 4] {
    if slot == "none" {
        return [0, 0, 0, 0];
    }
    let color = stroke_rgba(slot);
    [color[0], color[1], color[2], (alpha.clamp(0.0, 1.0) * 255.0).round() as u8]
}

fn blend_pixel(image: &mut RgbaImage, x: i32, y: i32, color: [u8; 4], opacity: f64) {
    if x < 0 || y < 0 || x >= image.width() as i32 || y >= image.height() as i32 {
        return;
    }
    let source_alpha = (color[3] as f64 / 255.0) * opacity.clamp(0.0, 1.0);
    if source_alpha <= 0.0 {
        return;
    }
    let pixel = image.get_pixel_mut(x as u32, y as u32);
    for channel in 0..3 {
        let destination = pixel.0[channel] as f64;
        pixel.0[channel] = (color[channel] as f64 * source_alpha + destination * (1.0 - source_alpha)).round().clamp(0.0, 255.0) as u8;
    }
    pixel.0[3] = 255;
}

fn draw_disc(image: &mut RgbaImage, cx: f64, cy: f64, radius: f64, color: [u8; 4], opacity: f64) {
    let r = radius.max(0.5);
    let min_x = (cx - r).floor() as i32;
    let max_x = (cx + r).ceil() as i32;
    let min_y = (cy - r).floor() as i32;
    let max_y = (cy + r).ceil() as i32;
    let r2 = r * r;
    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let dx = x as f64 + 0.5 - cx;
            let dy = y as f64 + 0.5 - cy;
            if dx * dx + dy * dy <= r2 {
                blend_pixel(image, x, y, color, opacity);
            }
        }
    }
}

fn draw_line(image: &mut RgbaImage, x0: f64, y0: f64, x1: f64, y1: f64, thickness: f64, color: [u8; 4], opacity: f64) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let length = dx.hypot(dy);
    let steps = length.ceil().max(1.0).min(6000.0) as usize;
    let radius = (thickness * 0.5).max(0.6);
    for step in 0..=steps {
        let t = step as f64 / steps as f64;
        draw_disc(image, x0 + dx * t, y0 + dy * t, radius, color, opacity);
    }
}

fn fill_rect_pixels(image: &mut RgbaImage, x0: f64, y0: f64, x1: f64, y1: f64, color: [u8; 4], opacity: f64) {
    let left = x0.min(x1).floor() as i32;
    let right = x0.max(x1).ceil() as i32;
    let top = y0.min(y1).floor() as i32;
    let bottom = y0.max(y1).ceil() as i32;
    for y in top..bottom {
        for x in left..right {
            blend_pixel(image, x, y, color, opacity);
        }
    }
}

fn stroke_rect_pixels(image: &mut RgbaImage, x0: f64, y0: f64, x1: f64, y1: f64, thickness: f64, color: [u8; 4], opacity: f64) {
    draw_line(image, x0, y0, x1, y0, thickness, color, opacity);
    draw_line(image, x1, y0, x1, y1, thickness, color, opacity);
    draw_line(image, x1, y1, x0, y1, thickness, color, opacity);
    draw_line(image, x0, y1, x0, y0, thickness, color, opacity);
}

fn fill_polygon_pixels(image: &mut RgbaImage, points: &[(f64, f64)], color: [u8; 4], opacity: f64) {
    if points.len() < 3 {
        return;
    }
    let min_y = points.iter().map(|point| point.1).fold(f64::INFINITY, f64::min).floor() as i32;
    let max_y = points.iter().map(|point| point.1).fold(f64::NEG_INFINITY, f64::max).ceil() as i32;
    for y in min_y..max_y {
        let scan_y = y as f64 + 0.5;
        let mut intersections: Vec<f64> = Vec::new();
        for index in 0..points.len() {
            let (x1, y1) = points[index];
            let (x2, y2) = points[(index + 1) % points.len()];
            if (y1 <= scan_y) != (y2 <= scan_y) {
                let t = (scan_y - y1) / (y2 - y1);
                intersections.push(x1 + t * (x2 - x1));
            }
        }
        intersections.sort_by(|left, right| left.partial_cmp(right).unwrap_or(std::cmp::Ordering::Equal));
        for pair in intersections.chunks_exact(2) {
            let left = pair[0].floor() as i32;
            let right = pair[1].ceil() as i32;
            for x in left..right {
                blend_pixel(image, x, y, color, opacity);
            }
        }
    }
}

fn element_points(element: &Value) -> Vec<(f64, f64)> {
    let x = field_f64(element, "x", 0.0);
    let y = field_f64(element, "y", 0.0);
    if let Some(points) = element.get("points").and_then(Value::as_array) {
        if !points.is_empty() {
            return points
                .iter()
                .map(|point| (x + field_f64(point, "x", 0.0), y + field_f64(point, "y", 0.0)))
                .collect();
        }
    }
    let width = field_f64(element, "width", 1.0);
    let height = field_f64(element, "height", 1.0);
    vec![(x, y), (x + width, y + height)]
}

// Basic Latin 8x8 bitmap font from font8x8_basic by Daniel Hepper / Marcel Sondaar (public domain).
static FONT_8X8: [[u8; 8]; 95] = [
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
    [0x18, 0x3C, 0x3C, 0x18, 0x18, 0x00, 0x18, 0x00],
    [0x36, 0x36, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
    [0x36, 0x36, 0x7F, 0x36, 0x7F, 0x36, 0x36, 0x00],
    [0x0C, 0x3E, 0x03, 0x1E, 0x30, 0x1F, 0x0C, 0x00],
    [0x00, 0x63, 0x33, 0x18, 0x0C, 0x66, 0x63, 0x00],
    [0x1C, 0x36, 0x1C, 0x6E, 0x3B, 0x33, 0x6E, 0x00],
    [0x06, 0x06, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00],
    [0x18, 0x0C, 0x06, 0x06, 0x06, 0x0C, 0x18, 0x00],
    [0x06, 0x0C, 0x18, 0x18, 0x18, 0x0C, 0x06, 0x00],
    [0x00, 0x66, 0x3C, 0xFF, 0x3C, 0x66, 0x00, 0x00],
    [0x00, 0x0C, 0x0C, 0x3F, 0x0C, 0x0C, 0x00, 0x00],
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C, 0x06],
    [0x00, 0x00, 0x00, 0x3F, 0x00, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C, 0x00],
    [0x60, 0x30, 0x18, 0x0C, 0x06, 0x03, 0x01, 0x00],
    [0x3E, 0x63, 0x73, 0x7B, 0x6F, 0x67, 0x3E, 0x00],
    [0x0C, 0x0E, 0x0C, 0x0C, 0x0C, 0x0C, 0x3F, 0x00],
    [0x1E, 0x33, 0x30, 0x1C, 0x06, 0x33, 0x3F, 0x00],
    [0x1E, 0x33, 0x30, 0x1C, 0x30, 0x33, 0x1E, 0x00],
    [0x38, 0x3C, 0x36, 0x33, 0x7F, 0x30, 0x78, 0x00],
    [0x3F, 0x03, 0x1F, 0x30, 0x30, 0x33, 0x1E, 0x00],
    [0x1C, 0x06, 0x03, 0x1F, 0x33, 0x33, 0x1E, 0x00],
    [0x3F, 0x33, 0x30, 0x18, 0x0C, 0x0C, 0x0C, 0x00],
    [0x1E, 0x33, 0x33, 0x1E, 0x33, 0x33, 0x1E, 0x00],
    [0x1E, 0x33, 0x33, 0x3E, 0x30, 0x18, 0x0E, 0x00],
    [0x00, 0x0C, 0x0C, 0x00, 0x00, 0x0C, 0x0C, 0x00],
    [0x00, 0x0C, 0x0C, 0x00, 0x00, 0x0C, 0x0C, 0x06],
    [0x18, 0x0C, 0x06, 0x03, 0x06, 0x0C, 0x18, 0x00],
    [0x00, 0x00, 0x3F, 0x00, 0x00, 0x3F, 0x00, 0x00],
    [0x06, 0x0C, 0x18, 0x30, 0x18, 0x0C, 0x06, 0x00],
    [0x1E, 0x33, 0x30, 0x18, 0x0C, 0x00, 0x0C, 0x00],
    [0x3E, 0x63, 0x7B, 0x7B, 0x7B, 0x03, 0x1E, 0x00],
    [0x0C, 0x1E, 0x33, 0x33, 0x3F, 0x33, 0x33, 0x00],
    [0x3F, 0x66, 0x66, 0x3E, 0x66, 0x66, 0x3F, 0x00],
    [0x3C, 0x66, 0x03, 0x03, 0x03, 0x66, 0x3C, 0x00],
    [0x1F, 0x36, 0x66, 0x66, 0x66, 0x36, 0x1F, 0x00],
    [0x7F, 0x46, 0x16, 0x1E, 0x16, 0x46, 0x7F, 0x00],
    [0x7F, 0x46, 0x16, 0x1E, 0x16, 0x06, 0x0F, 0x00],
    [0x3C, 0x66, 0x03, 0x03, 0x73, 0x66, 0x7C, 0x00],
    [0x33, 0x33, 0x33, 0x3F, 0x33, 0x33, 0x33, 0x00],
    [0x1E, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x1E, 0x00],
    [0x78, 0x30, 0x30, 0x30, 0x33, 0x33, 0x1E, 0x00],
    [0x67, 0x66, 0x36, 0x1E, 0x36, 0x66, 0x67, 0x00],
    [0x0F, 0x06, 0x06, 0x06, 0x46, 0x66, 0x7F, 0x00],
    [0x63, 0x77, 0x7F, 0x7F, 0x6B, 0x63, 0x63, 0x00],
    [0x63, 0x67, 0x6F, 0x7B, 0x73, 0x63, 0x63, 0x00],
    [0x1C, 0x36, 0x63, 0x63, 0x63, 0x36, 0x1C, 0x00],
    [0x3F, 0x66, 0x66, 0x3E, 0x06, 0x06, 0x0F, 0x00],
    [0x1E, 0x33, 0x33, 0x33, 0x3B, 0x1E, 0x38, 0x00],
    [0x3F, 0x66, 0x66, 0x3E, 0x36, 0x66, 0x67, 0x00],
    [0x1E, 0x33, 0x07, 0x0E, 0x38, 0x33, 0x1E, 0x00],
    [0x3F, 0x2D, 0x0C, 0x0C, 0x0C, 0x0C, 0x1E, 0x00],
    [0x33, 0x33, 0x33, 0x33, 0x33, 0x33, 0x3F, 0x00],
    [0x33, 0x33, 0x33, 0x33, 0x33, 0x1E, 0x0C, 0x00],
    [0x63, 0x63, 0x63, 0x6B, 0x7F, 0x77, 0x63, 0x00],
    [0x63, 0x63, 0x36, 0x1C, 0x1C, 0x36, 0x63, 0x00],
    [0x33, 0x33, 0x33, 0x1E, 0x0C, 0x0C, 0x1E, 0x00],
    [0x7F, 0x63, 0x31, 0x18, 0x4C, 0x66, 0x7F, 0x00],
    [0x1E, 0x06, 0x06, 0x06, 0x06, 0x06, 0x1E, 0x00],
    [0x03, 0x06, 0x0C, 0x18, 0x30, 0x60, 0x40, 0x00],
    [0x1E, 0x18, 0x18, 0x18, 0x18, 0x18, 0x1E, 0x00],
    [0x08, 0x1C, 0x36, 0x63, 0x00, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF],
    [0x0C, 0x0C, 0x18, 0x00, 0x00, 0x00, 0x00, 0x00],
    [0x00, 0x00, 0x1E, 0x30, 0x3E, 0x33, 0x6E, 0x00],
    [0x07, 0x06, 0x06, 0x3E, 0x66, 0x66, 0x3B, 0x00],
    [0x00, 0x00, 0x1E, 0x33, 0x03, 0x33, 0x1E, 0x00],
    [0x38, 0x30, 0x30, 0x3e, 0x33, 0x33, 0x6E, 0x00],
    [0x00, 0x00, 0x1E, 0x33, 0x3f, 0x03, 0x1E, 0x00],
    [0x1C, 0x36, 0x06, 0x0f, 0x06, 0x06, 0x0F, 0x00],
    [0x00, 0x00, 0x6E, 0x33, 0x33, 0x3E, 0x30, 0x1F],
    [0x07, 0x06, 0x36, 0x6E, 0x66, 0x66, 0x67, 0x00],
    [0x0C, 0x00, 0x0E, 0x0C, 0x0C, 0x0C, 0x1E, 0x00],
    [0x30, 0x00, 0x30, 0x30, 0x30, 0x33, 0x33, 0x1E],
    [0x07, 0x06, 0x66, 0x36, 0x1E, 0x36, 0x67, 0x00],
    [0x0E, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x1E, 0x00],
    [0x00, 0x00, 0x33, 0x7F, 0x7F, 0x6B, 0x63, 0x00],
    [0x00, 0x00, 0x1F, 0x33, 0x33, 0x33, 0x33, 0x00],
    [0x00, 0x00, 0x1E, 0x33, 0x33, 0x33, 0x1E, 0x00],
    [0x00, 0x00, 0x3B, 0x66, 0x66, 0x3E, 0x06, 0x0F],
    [0x00, 0x00, 0x6E, 0x33, 0x33, 0x3E, 0x30, 0x78],
    [0x00, 0x00, 0x3B, 0x6E, 0x66, 0x06, 0x0F, 0x00],
    [0x00, 0x00, 0x3E, 0x03, 0x1E, 0x30, 0x1F, 0x00],
    [0x08, 0x0C, 0x3E, 0x0C, 0x0C, 0x2C, 0x18, 0x00],
    [0x00, 0x00, 0x33, 0x33, 0x33, 0x33, 0x6E, 0x00],
    [0x00, 0x00, 0x33, 0x33, 0x33, 0x1E, 0x0C, 0x00],
    [0x00, 0x00, 0x63, 0x6B, 0x7F, 0x7F, 0x36, 0x00],
    [0x00, 0x00, 0x63, 0x36, 0x1C, 0x36, 0x63, 0x00],
    [0x00, 0x00, 0x33, 0x33, 0x33, 0x3E, 0x30, 0x1F],
    [0x00, 0x00, 0x3F, 0x19, 0x0C, 0x26, 0x3F, 0x00],
    [0x38, 0x0C, 0x0C, 0x07, 0x0C, 0x0C, 0x38, 0x00],
    [0x18, 0x18, 0x18, 0x00, 0x18, 0x18, 0x18, 0x00],
    [0x07, 0x0C, 0x0C, 0x38, 0x0C, 0x0C, 0x07, 0x00],
    [0x6E, 0x3B, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
];

fn glyph_block(font_px: f64) -> f64 {
    (font_px / 8.0).max(1.0)
}

fn glyph_for(ch: char) -> &'static [u8; 8] {
    let code = if (' '..='~').contains(&ch) { ch as u8 } else { b'?' };
    &FONT_8X8[(code - 32) as usize]
}

fn draw_glyph(image: &mut RgbaImage, ch: char, x: f64, y: f64, block: f64, color: [u8; 4], opacity: f64) {
    let glyph = glyph_for(ch);
    for (row, bits) in glyph.iter().enumerate() {
        let bits = *bits;
        let mut column = 0usize;
        while column < 8 {
            if bits & (1u8 << column) == 0 {
                column += 1;
                continue;
            }
            let start = column;
            while column < 8 && bits & (1u8 << column) != 0 {
                column += 1;
            }
            fill_rect_pixels(
                image,
                x + start as f64 * block,
                y + row as f64 * block,
                x + column as f64 * block,
                y + (row + 1) as f64 * block,
                color,
                opacity,
            );
        }
    }
}

fn wrap_text(text: &str, font_px: f64, max_width_px: Option<f64>) -> Vec<String> {
    let Some(max_width_px) = max_width_px else {
        return text.split('\n').map(str::to_string).collect();
    };
    let advance = 7.0 * glyph_block(font_px);
    let limit = ((max_width_px / advance).floor() as usize).max(1);
    let mut lines = Vec::new();
    for paragraph in text.split('\n') {
        let mut current: Vec<char> = Vec::new();
        for word in paragraph.split_whitespace() {
            let mut rest: Vec<char> = word.chars().collect();
            if current.is_empty() {
                while rest.len() > limit {
                    lines.push(rest.drain(..limit).collect());
                }
                current = rest;
                continue;
            }
            if current.len() + 1 + rest.len() <= limit {
                current.push(' ');
                current.extend(rest);
                continue;
            }
            lines.push(current.iter().collect());
            current = Vec::new();
            while rest.len() > limit {
                lines.push(rest.drain(..limit).collect());
            }
            current = rest;
        }
        if !current.is_empty() {
            lines.push(current.iter().collect());
        }
    }
    lines
}

fn draw_text_block(
    image: &mut RgbaImage,
    text: &str,
    x: f64,
    y: f64,
    font_px: f64,
    color: [u8; 4],
    opacity: f64,
    align: &str,
    box_width: Option<f64>,
    wrap_width: Option<f64>,
) {
    if text.is_empty() || font_px <= 0.0 {
        return;
    }
    let block = glyph_block(font_px);
    let advance = 7.0 * block;
    let line_height = font_px * 1.25;
    for (index, line) in wrap_text(text, font_px, wrap_width).into_iter().enumerate() {
        let width = line.chars().count() as f64 * advance;
        let available = box_width.filter(|value| *value > 0.0);
        let start_x = match align {
            "center" => x + available.map_or(0.0, |value| (value - width) / 2.0),
            "right" => x + available.map_or(0.0, |value| value - width),
            _ => x,
        };
        let line_y = y + index as f64 * line_height;
        for (column, ch) in line.chars().enumerate() {
            draw_glyph(image, ch, start_x + column as f64 * advance, line_y, block, color, opacity);
        }
    }
}

fn draw_element(
    image: &mut RgbaImage,
    element: &Value,
    document: &WhiteboardDocument,
    root: &Path,
    min_x: f64,
    min_y: f64,
    scale: f64,
) {
    let to_x = |value: f64| (value - min_x) * scale;
    let to_y = |value: f64| (value - min_y) * scale;
    let kind = field_str(element, "type", "");
    let opacity = (field_f64(element, "opacity", 100.0) / 100.0).clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }
    let x = field_f64(element, "x", 0.0);
    let y = field_f64(element, "y", 0.0);
    let width = field_f64(element, "width", 1.0).max(1.0);
    let height = field_f64(element, "height", 1.0).max(1.0);
    let stroke_width = field_f64(element, "strokeWidth", 2.0).max(1.0);
    let thickness = (stroke_width * scale).max(1.0);
    let stroke_slot = field_str(element, "strokeColor", "ink");
    let background_slot = field_str(element, "backgroundColor", "none");
    let fill_style = field_str(element, "fillStyle", "hachure");
    let stroke = stroke_rgba(stroke_slot);
    let x0 = to_x(x);
    let y0 = to_y(y);
    let x1 = to_x(x + width);
    let y1 = to_y(y + height);
    match kind {
        "rectangle" => {
            if background_slot != "none" && fill_style != "none" {
                fill_rect_pixels(image, x0, y0, x1, y1, fill_rgba(background_slot, 0.45), opacity);
            }
            if stroke_slot != "none" {
                stroke_rect_pixels(image, x0, y0, x1, y1, thickness, stroke, opacity);
            }
        }
        "sticky" => {
            let fill_slot = if background_slot == "none" { "yellow" } else { background_slot };
            fill_rect_pixels(image, x0, y0, x1, y1, fill_rgba(fill_slot, 0.72), opacity);
            if stroke_slot != "none" {
                stroke_rect_pixels(image, x0, y0, x1, y1, (thickness * 0.75).max(1.0), stroke, opacity * 0.45);
            }
            let padding = 14.0 * scale;
            let text_width = ((x1 - x0) - padding * 2.0).max(1.0);
            let font_size = field_f64(element, "fontSize", 20.0).clamp(4.0, 400.0);
            let text_color = if stroke_slot == "none" { [238, 238, 236, 255] } else { stroke };
            draw_text_block(
                image,
                field_str(element, "text", ""),
                x0 + padding,
                y0 + padding,
                font_size * scale,
                text_color,
                opacity,
                field_str(element, "textAlign", "left"),
                Some(text_width),
                Some(text_width),
            );
        }
        "text" => {
            let font_size = field_f64(element, "fontSize", 20.0).clamp(4.0, 400.0);
            let text_color = if stroke_slot == "none" { [238, 238, 236, 255] } else { stroke };
            draw_text_block(
                image,
                field_str(element, "text", ""),
                x0,
                y0,
                font_size * scale,
                text_color,
                opacity,
                field_str(element, "textAlign", "left"),
                Some((x1 - x0).max(1.0)),
                None,
            );
        }
        "ellipse" => {
            let cx = (x0 + x1) / 2.0;
            let cy = (y0 + y1) / 2.0;
            let rx = ((x1 - x0) / 2.0).max(1.0);
            let ry = ((y1 - y0) / 2.0).max(1.0);
            if background_slot != "none" && fill_style != "none" {
                let fill = fill_rgba(background_slot, 0.45);
                for py in (cy - ry).floor() as i32..=(cy + ry).ceil() as i32 {
                    for px in (cx - rx).floor() as i32..=(cx + rx).ceil() as i32 {
                        let dx = (px as f64 + 0.5 - cx) / rx;
                        let dy = (py as f64 + 0.5 - cy) / ry;
                        if dx * dx + dy * dy <= 1.0 {
                            blend_pixel(image, px, py, fill, opacity);
                        }
                    }
                }
            }
            if stroke_slot != "none" {
                let steps = (((rx + ry) * PI * 2.0).ceil() as usize).clamp(48, 2048);
                let mut previous = (cx + rx, cy);
                for step in 1..=steps {
                    let angle = (step as f64 / steps as f64) * PI * 2.0;
                    let next = (cx + rx * angle.cos(), cy + ry * angle.sin());
                    draw_line(image, previous.0, previous.1, next.0, next.1, thickness, stroke, opacity);
                    previous = next;
                }
            }
        }
        "diamond" => {
            let points = [( (x0 + x1) / 2.0, y0), (x1, (y0 + y1) / 2.0), ((x0 + x1) / 2.0, y1), (x0, (y0 + y1) / 2.0)];
            if background_slot != "none" && fill_style != "none" {
                fill_polygon_pixels(image, &points, fill_rgba(background_slot, 0.45), opacity);
            }
            if stroke_slot != "none" {
                for index in 0..4 {
                    let start = points[index];
                    let end = points[(index + 1) % 4];
                    draw_line(image, start.0, start.1, end.0, end.1, thickness, stroke, opacity);
                }
            }
        }
        "line" | "arrow" | "freedraw" => {
            let points = element_points(element);
            if stroke_slot != "none" && points.len() >= 2 {
                for pair in points.windows(2) {
                    draw_line(image, to_x(pair[0].0), to_y(pair[0].1), to_x(pair[1].0), to_y(pair[1].1), thickness, stroke, opacity);
                }
                if kind == "arrow" {
                    let tip = points[points.len() - 1];
                    let previous = points[points.len() - 2];
                    let head = field_str(element, "arrowhead", "arrow");
                    let angle = (tip.1 - previous.1).atan2(tip.0 - previous.0);
                    let length = 14.0 + stroke_width * 2.0;
                    let spread = PI / 7.0;
                    let left_world = (tip.0 - length * (angle - spread).cos(), tip.1 - length * (angle - spread).sin());
                    let right_world = (tip.0 - length * (angle + spread).cos(), tip.1 - length * (angle + spread).sin());
                    let tip_px = (to_x(tip.0), to_y(tip.1));
                    let left_px = (to_x(left_world.0), to_y(left_world.1));
                    let right_px = (to_x(right_world.0), to_y(right_world.1));
                    if head == "triangle" {
                        fill_polygon_pixels(image, &[tip_px, left_px, right_px], stroke, opacity);
                    } else if head != "none" {
                        draw_line(image, left_px.0, left_px.1, tip_px.0, tip_px.1, thickness, stroke, opacity);
                        draw_line(image, right_px.0, right_px.1, tip_px.0, tip_px.1, thickness, stroke, opacity);
                    }
                }
            }
        }
        "frame" => {
            stroke_rect_pixels(image, x0, y0, x1, y1, 1.5_f64.max(scale), [140, 140, 140, 255], opacity * 0.7);
            draw_text_block(
                image,
                field_str(element, "name", "Frame"),
                x0,
                (y0 - 16.0 * scale).max(0.0),
                13.0 * scale,
                [165, 165, 165, 255],
                opacity * 0.8,
                "left",
                None,
                None,
            );
        }
        "image" => {
            let asset_id = field_str(element, "assetId", "");
            let Some(asset) = document.assets.iter().find(|entry| entry.id == asset_id) else {
                return;
            };
            let extension = match asset.mime_type.as_str() {
                "image/png" => "png",
                "image/jpeg" => "jpg",
                "image/webp" => "webp",
                "image/gif" => "gif",
                _ => return,
            };
            let path = root.join("assets").join(&document.id).join(format!("{}.{}", asset.id, extension));
            let Ok(bytes) = fs::read(path) else {
                return;
            };
            let Ok(decoded) = image::load_from_memory(&bytes) else {
                return;
            };
            let target_width = ((x1 - x0).round().max(1.0) as u32).min(image.width().max(1));
            let target_height = ((y1 - y0).round().max(1.0) as u32).min(image.height().max(1));
            let resized = image::imageops::resize(&decoded.to_rgba8(), target_width, target_height, image::imageops::FilterType::Triangle);
            let origin_x = x0.round() as i32;
            let origin_y = y0.round() as i32;
            for (pixel_x, pixel_y, pixel) in resized.enumerate_pixels() {
                blend_pixel(image, origin_x + pixel_x as i32, origin_y + pixel_y as i32, [pixel[0], pixel[1], pixel[2], pixel[3]], opacity);
            }
        }
        _ => {}
    }
}

pub fn render_document(document: &WhiteboardDocument, root: &Path, max_dimension: u32) -> Result<WhiteboardSnapshot, String> {
    if document.elements.is_empty() {
        return Err("Whiteboard is empty".into());
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for element in &document.elements {
        let x = field_f64(element, "x", 0.0);
        let y = field_f64(element, "y", 0.0);
        let width = field_f64(element, "width", 1.0).max(1.0);
        let height = field_f64(element, "height", 1.0).max(1.0);
        if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() {
            continue;
        }
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + width);
        max_y = max_y.max(y + height);
    }
    if !min_x.is_finite() || !max_x.is_finite() {
        return Err("Whiteboard has no drawable bounds".into());
    }
    let padding = 24.0;
    min_x -= padding;
    min_y -= padding;
    max_x += padding;
    max_y += padding;
    let world_width = (max_x - min_x).max(1.0);
    let world_height = (max_y - min_y).max(1.0);
    let bounded_max = max_dimension.clamp(256, 2400) as f64;
    let scale = (bounded_max / world_width.max(world_height)).min(2.0).max(0.02);
    let pixel_width = ((world_width * scale).round() as u32).clamp(1, bounded_max as u32);
    let pixel_height = ((world_height * scale).round() as u32).clamp(1, bounded_max as u32);
    let mut image = RgbaImage::from_pixel(pixel_width, pixel_height, Rgba([27, 26, 25, 255]));
    let frames: Vec<&Value> = document.elements.iter().filter(|element| field_str(element, "type", "") == "frame").collect();
    let others: Vec<&Value> = document.elements.iter().filter(|element| field_str(element, "type", "") != "frame").collect();
    for element in frames.into_iter().chain(others.into_iter()) {
        draw_element(&mut image, element, document, root, min_x, min_y, scale);
    }
    let mut cursor = Cursor::new(Vec::new());
    let encoder = PngEncoder::new(&mut cursor);
    encoder
        .write_image(image.as_raw(), pixel_width, pixel_height, ExtendedColorType::Rgba8)
        .map_err(|error| format!("Could not encode whiteboard snapshot: {}", error))?;
    let png_base64 = base64::engine::general_purpose::STANDARD.encode(cursor.into_inner());
    Ok(WhiteboardSnapshot {
        png_base64,
        width: pixel_width,
        height: pixel_height,
        revision: document.revision,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::whiteboards::WhiteboardAppState;
    use serde_json::json;
    use std::path::PathBuf;

    #[test]
    fn renders_geometric_annotations_to_png() {
        let document = WhiteboardDocument {
            version: 1,
            id: "wb-test".into(),
            name: "Test".into(),
            revision: 3,
            created_at: 0,
            updated_at: 0,
            elements: vec![
                json!({ "id": "el1", "type": "rectangle", "x": 10.0, "y": 20.0, "width": 120.0, "height": 80.0, "strokeColor": "ink", "backgroundColor": "none", "fillStyle": "hachure", "strokeWidth": 2.0, "strokeStyle": "solid", "roughness": 1.0, "opacity": 100.0 }),
                json!({ "id": "el2", "type": "arrow", "x": 150.0, "y": 40.0, "width": 80.0, "height": 40.0, "points": [{ "x": 0.0, "y": 40.0 }, { "x": 80.0, "y": 0.0 }], "arrowhead": "arrow", "strokeColor": "red", "backgroundColor": "none", "fillStyle": "none", "strokeWidth": 2.0, "strokeStyle": "solid", "roughness": 1.0, "opacity": 100.0 })
            ],
            assets: vec![],
            app_state: WhiteboardAppState::default(),
        };
        let snapshot = render_document(&document, &PathBuf::from("."), 800).unwrap();
        assert!(snapshot.width > 100);
        assert!(snapshot.height > 50);
        assert!(!snapshot.png_base64.is_empty());
        assert_eq!(snapshot.revision, 3);
    }

    #[test]
    fn renders_text_glyphs_to_png() {
        use base64::Engine as _;
        let document = WhiteboardDocument {
            version: 1,
            id: "wb-test".into(),
            name: "Text".into(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
            elements: vec![
                json!({ "id": "t1", "type": "text", "x": 20.0, "y": 20.0, "width": 180.0, "height": 32.0, "text": "Look here", "fontSize": 24.0, "strokeColor": "ink", "opacity": 100.0 }),
                json!({ "id": "s1", "type": "sticky", "x": 220.0, "y": 20.0, "width": 140.0, "height": 90.0, "text": "Wrap this note text", "fontSize": 18.0, "strokeColor": "ink", "backgroundColor": "yellow", "opacity": 100.0 })
            ],
            assets: vec![],
            app_state: WhiteboardAppState::default(),
        };
        let snapshot = render_document(&document, &PathBuf::from("."), 600).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD.decode(&snapshot.png_base64).unwrap();
        let decoded = image::load_from_memory(&bytes).unwrap().to_rgba8();
        let bright = decoded.pixels().filter(|pixel| pixel[0] > 150 && pixel[1] > 150 && pixel[2] > 150).count();
        assert!(bright > 20, "expected rendered glyph pixels, got {}", bright);
    }

    #[test]
    fn rejects_empty_boards() {
        let document = WhiteboardDocument {
            version: 1,
            id: "wb-test".into(),
            name: "Empty".into(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
            elements: vec![],
            assets: vec![],
            app_state: WhiteboardAppState::default(),
        };
        assert!(render_document(&document, &PathBuf::from("."), 800).is_err());
    }
}
