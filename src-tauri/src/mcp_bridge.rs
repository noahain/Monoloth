use std::io::{BufRead, BufReader, Write};
use std::net::{Shutdown, TcpStream};

use crate::mcp::{endpoint_path, Endpoint, MAX_LINE_BYTES};

fn read_endpoint() -> Result<Endpoint, String> {
    let path = endpoint_path();
    let text = std::fs::read_to_string(&path).map_err(|_| {
        format!("Monoloth MCP endpoint not found at {}. Start Monoloth and enable MCP in Settings.", path.display())
    })?;
    serde_json::from_str::<Endpoint>(&text).map_err(|error| format!("Invalid Monoloth MCP endpoint file: {}", error))
}

pub fn run_mcp_stdio_bridge() -> i32 {
    let endpoint = match read_endpoint() {
        Ok(value) => value,
        Err(error) => {
            eprintln!("{}", error);
            return 1;
        }
    };
    let stream = match TcpStream::connect(("127.0.0.1", endpoint.port)) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("Monoloth is not reachable on 127.0.0.1:{}: {}", endpoint.port, error);
            return 1;
        }
    };
    let Ok(mut writer) = stream.try_clone() else {
        eprintln!("Could not prepare MCP socket");
        return 1;
    };
    let token = serde_json::to_string(&endpoint.token).unwrap_or_else(|_| "\"\"".to_string());
    let auth = format!("{{\"auth\":{}}}\n", token);
    if writer.write_all(auth.as_bytes()).and_then(|_| writer.flush()).is_err() {
        eprintln!("Could not authenticate with Monoloth MCP");
        return 1;
    }
    let Ok(reader_stream) = stream.try_clone() else {
        eprintln!("Could not prepare MCP reader");
        return 1;
    };
    std::thread::spawn(move || {
        let mut reader = BufReader::new(reader_stream);
        let mut stdout = std::io::stdout().lock();
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => {
                    let _ = stdout.flush();
                    std::process::exit(0);
                }
                Ok(_) => {
                    if line.len() > MAX_LINE_BYTES {
                        eprintln!("MCP message exceeds 8 MiB limit");
                        std::process::exit(1);
                    }
                    if stdout.write_all(line.as_bytes()).and_then(|_| stdout.flush()).is_err() {
                        std::process::exit(0);
                    }
                }
            }
        }
    });
    let stdin = std::io::stdin();
    let mut reader = BufReader::new(stdin.lock());
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                if line.len() > MAX_LINE_BYTES {
                    eprintln!("MCP message exceeds 8 MiB limit");
                    return 1;
                }
                if writer.write_all(line.as_bytes()).and_then(|_| writer.flush()).is_err() {
                    eprintln!("Monoloth MCP connection closed");
                    return 1;
                }
            }
            Err(_) => return 1,
        }
    }
    let _ = writer.shutdown(Shutdown::Write);
    0
}
