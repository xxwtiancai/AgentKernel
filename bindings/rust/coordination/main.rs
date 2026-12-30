use std::env;
use std::io::Write;
use std::process::{Command, Stdio};

const BRIDGE: &str = r#"import {runLines} from "agentkernel-scheduler/line"; await runLines(process);"#;
const TASK: &str = "9007199254740993";

fn node(args: &[&str], input: &[u8]) -> Vec<u8> {
    let mut child = Command::new("node")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start Node");
    child.stdin.take().unwrap().write_all(input).unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    output.stdout
}

fn order_total(input: &str, answer: &str) -> Option<u32> {
    let quantity = input.parse::<u32>().ok()?;
    let price = answer.parse::<u32>().ok()?;
    if quantity.to_string() != input || price.to_string() != answer {
        return None;
    }
    quantity.checked_mul(price)
}

fn main() {
    let args: Vec<_> = env::args().collect();
    if args.len() != 4 {
        eprintln!("usage: client DATABASE QUANTITY PRICE");
        std::process::exit(2);
    }
    if order_total(&args[2], &args[3]).is_none() {
        eprintln!("invalid order");
        std::process::exit(2);
    }
    let call = |role: &str, want: &str, op: &str, request: &str, fields: &[&str]| -> Vec<String> {
        let mut encode = vec!["json.mjs", "encode", op, request, TASK];
        encode.extend_from_slice(fields);
        let input = node(&encode, &[]);
        let output = node(
            &["--input-type=module", "--eval", BRIDGE, "--", &args[1], "shop", role],
            &input,
        );
        let decoded = String::from_utf8(node(&["json.mjs", "decode"], &output)).unwrap();
        let reply: Vec<_> = decoded.split('\0').collect();
        assert_eq!(reply[0], want);
        assert_eq!(reply[1], request);
        assert_eq!(reply[2], if want == "error" { "invalid" } else { TASK });
        reply[3..].iter().map(|value| value.to_string()).collect()
    };

    call("owner", "applied", "submit", "order", &[&args[2]]);
    call("owner", "duplicate", "submit", "order", &[&args[2]]);
    let first = call("worker", "ready", "read", "first", &[]);
    let start = call("worker", "start", "claim", "reserve", &[&first[0]]);
    assert_eq!(start.len(), 3);
    assert_eq!(start[2], args[2]);
    call("worker", "applied", "ask", "ask", &[&start[0], &start[1], "Q", "单价🌲?"]);
    call("owner", "error", "future", "unsupported", &[]);
    call("owner", "error", "reply", "missing", &["Q"]);
    let wait = call("owner", "waiting", "read", "question", &[]);
    assert_eq!(wait, ["Q", "单价🌲?"]);
    call("owner", "applied", "reply", "price", &[&wait[0], &args[3]]);
    let second = call("worker", "ready", "read", "next", &[]);
    let resume = call("worker", "resume", "claim", "resume", &[&second[0]]);
    assert_eq!(resume.len(), 5);
    assert_eq!(resume[0], start[0]);
    assert_ne!(resume[1], start[1]);
    assert_eq!(resume[2], start[2]);
    assert_eq!(resume[3], wait[0]);
    assert_eq!(resume[4], args[3]);
    let total = order_total(&resume[2], &resume[4]).expect("invalid reply").to_string();
    for outcome in ["applied", "duplicate"] {
        call("worker", outcome, "commit", "total", &[&resume[0], &resume[1], &total]);
    }
    let result = call("owner", "succeeded", "read", "result", &[]);
    assert_eq!(result, [total]);
    println!("{}", result[0]);
}
