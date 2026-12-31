//! The start of a supervisor: what the daemon sends it, and what it answers.

use std::{collections::HashMap, process::Stdio, time::Duration};

use serde::{Deserialize, Serialize};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    time,
};

use crate::store::{JobDirectory, StoredJob};

const ANSWER_WAIT: Duration = Duration::from_secs(10);

/// The running binary, on Linux. After an upgrade its path names another file or
/// none.
const OWN_BINARY: &str = "/proc/self/exe";

/// The supervisor reads this from its stdin. The arguments of a process and its
/// files are readable by others, and the environment can hold secrets.
#[derive(Serialize, Deserialize)]
pub struct Launch {
    pub start: StoredJob,
    /// The whole environment of the command.
    pub env: HashMap<String, String>,
    pub output_ceiling: u64,
}

/// One line on the stdout of the supervisor.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    Started,
    /// `bash` did not start, for this reason.
    Refused(String),
}

/// Starts the supervisor and waits for its answer. There is none when the
/// supervisor ended before it started the command, or when it takes too long.
/// The lock then decides what becomes of the job.
pub async fn launch(directory: &JobDirectory, launch: &Launch) -> Option<Answer> {
    let mut supervisor = match spawn(directory) {
        Ok(supervisor) => supervisor,
        Err(error) => {
            return Some(Answer::Refused(format!(
                "Unable to start the job supervisor: {error}"
            )));
        }
    };
    let answer = time::timeout(ANSWER_WAIT, exchange(&mut supervisor, launch))
        .await
        .ok()
        .flatten();
    // Reaps a supervisor that ends before the daemon. The kernel gives one that
    // outlives the daemon to another parent.
    tokio::spawn(async move { supervisor.wait().await });
    answer
}

fn spawn(directory: &JobDirectory) -> std::io::Result<Child> {
    Command::new(OWN_BINARY)
        .arg0("stead-machine")
        .arg("supervise-job")
        .arg(directory.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
}

async fn exchange(supervisor: &mut Child, launch: &Launch) -> Option<Answer> {
    let data = serde_json::to_vec(launch).ok()?;
    // The end of the pipe ends the data. A supervisor that ended does not read
    // it, and then the end of its stdout says so.
    let _ = supervisor.stdin.take()?.write_all(&data).await;
    let mut line = String::new();
    BufReader::new(supervisor.stdout.take()?)
        .read_line(&mut line)
        .await
        .ok()?;
    serde_json::from_str(&line).ok()
}
