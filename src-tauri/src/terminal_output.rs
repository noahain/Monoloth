pub const MAX_BUFFER_BYTES: usize = 262_144;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TerminalOutput {
    pub text: String,
    pub truncated: bool,
    pub exited: bool,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Default)]
pub struct OutputBuffer {
    raw: String,
    truncated: bool,
    exited: bool,
    cols: u16,
    rows: u16,
}

impl OutputBuffer {
    pub fn new(cols: u16, rows: u16) -> Self {
        Self {
            raw: String::new(),
            truncated: false,
            exited: false,
            cols,
            rows,
        }
    }

    pub fn set_size(&mut self, cols: u16, rows: u16) {
        self.cols = cols;
        self.rows = rows;
    }

    pub fn push(&mut self, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        self.raw.push_str(chunk);
        if self.raw.len() > MAX_BUFFER_BYTES {
            let mut cut = self.raw.len() - MAX_BUFFER_BYTES;
            while cut < self.raw.len() && !self.raw.is_char_boundary(cut) {
                cut += 1;
            }
            self.raw.drain(..cut);
            self.truncated = true;
        }
    }

    pub fn mark_exited(&mut self) {
        self.exited = true;
    }

    pub fn size(&self) -> (u16, u16) {
        (self.cols, self.rows)
    }

    pub fn exited(&self) -> bool {
        self.exited
    }

    pub fn snapshot(&self, max_chars: Option<usize>) -> TerminalOutput {
        let mut text = strip_terminal_control(&self.raw);
        let mut truncated = self.truncated;
        if let Some(limit) = max_chars {
            let count = text.chars().count();
            if count > limit {
                text = text.chars().skip(count - limit).collect();
                truncated = true;
            }
        }
        TerminalOutput {
            text,
            truncated,
            exited: self.exited,
            cols: self.cols,
            rows: self.rows,
        }
    }
}

pub fn strip_terminal_control(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\x1b' => match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    while let Some(next) = chars.next() {
                        if ('@'..='~').contains(&next) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(next) = chars.next() {
                        if next == '\x07' {
                            break;
                        }
                        if next == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    chars.next();
                }
                None => {}
            },
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                    out.push('\n');
                } else if let Some(position) = out.rfind('\n') {
                    out.truncate(position + 1);
                } else {
                    out.clear();
                }
            }
            '\x08' => {
                out.pop();
            }
            '\n' | '\t' => out.push(ch),
            value if value.is_control() => {}
            value => out.push(value),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_csi_osc_and_control_sequences() {
        let raw = "a\x1b[31mred\x1b[0m b\x1b]0;title\x07 c\r\nd\x08e\x00";
        assert_eq!(strip_terminal_control(raw), "ared b c\ne");
    }

    #[test]
    fn lone_carriage_return_rewrites_the_current_line() {
        assert_eq!(strip_terminal_control("10%\r20%\rdone\nnext"), "done\nnext");
    }

    #[test]
    fn buffer_trims_oldest_data_and_marks_truncated() {
        let mut buffer = OutputBuffer::new(80, 24);
        buffer.push(&"x".repeat(MAX_BUFFER_BYTES + 100));
        let snapshot = buffer.snapshot(None);
        assert!(snapshot.truncated);
        assert_eq!(snapshot.text.len(), MAX_BUFFER_BYTES);
        assert_eq!(snapshot.cols, 80);
        assert_eq!(snapshot.rows, 24);
    }

    #[test]
    fn snapshot_tail_limit_and_exit_flag() {
        let mut buffer = OutputBuffer::new(120, 40);
        buffer.push("line one\nline two\n");
        buffer.mark_exited();
        buffer.set_size(100, 30);
        let snapshot = buffer.snapshot(Some(8));
        assert_eq!(snapshot.text, "line two");
        assert!(snapshot.truncated);
        assert!(snapshot.exited);
        assert_eq!(snapshot.cols, 100);
        assert_eq!(snapshot.rows, 30);
    }
}
