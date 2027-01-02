//! The job supervisor: a process that starts one command, records its output,
//! enforces its lifetime, and writes its result. It ends with its job, and not
//! with the daemon that started it.

use std::{
    fs::{File, OpenOptions},
    io::Write,
    os::unix::process::ExitStatusExt,
    path::Path,
    process::{ExitStatus, Stdio},
    time::Duration,
};

use anyhow::Context as _;
use machine_protocol::v1::{JobState, LostCause};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    net::unix::pipe,
    process::Command,
    task::JoinHandle,
    time::{Instant, sleep, timeout, timeout_at},
};

use crate::{
    STOP_BUDGET,
    group::{Leader, ProcessGroup},
    launch::{Answer, Launch},
    now_ms,
    store::{JobDirectory, Settlement, Stream},
};

const SIGKILL: i32 = 9;

/// Why the supervisor stopped waiting for its command.
#[derive(Clone, Copy)]
enum End {
    Exited(ExitStatus),
    Stopped,
    Expired,
}

/// Runs the job of this directory, with the start data on stdin.
pub fn supervise(directory: &Path) -> anyhow::Result<()> {
    // The hangup of a terminal or a signal to the group of the daemon must not
    // reach the job.
    rustix::process::setsid().context("the supervisor needs a session of its own")?;
    // A daemon that ends here leaves incomplete data, and the job never starts.
    let launch: Launch = serde_json::from_reader(std::io::stdin().lock())
        .context("the start data is not complete")?;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(run(&JobDirectory::at(directory.to_owned()), &launch))
}

/// The order of the start:
///
/// 1. The pipe opens first, so a stop that the daemon sends from now on stays.
/// 2. The lock. While another daemon holds it, that daemon may write `lost`.
/// 3. A result, or a deleted job, means that the command must never run.
/// 4. A stop that is in the pipe already.
/// 5. The command, its process in `process.json`, and then the answer.
async fn run(directory: &JobDirectory, launch: &Launch) -> anyhow::Result<()> {
    let mut control = directory.control()?;
    let _lock = directory.lock_for_supervisor()?;
    if !directory.awaits_command()? {
        return Ok(());
    }
    if stop_is_waiting(&control) {
        let cancelled = Settlement {
            state: JobState::Cancelled,
            ended_at_ms: now_ms(),
            exit_code: None,
            signal: None,
            lost_cause: None,
        };
        return Ok(directory.record(&directory.describe(&launch.start, cancelled))?);
    }
    let record = directory.expect_command()?;
    let mut child = match command(launch).spawn() {
        Ok(child) => child,
        Err(error) => {
            // Before the answer: the daemon can be gone, and the next one must
            // not look for a command.
            let _ = directory.expect_no_command();
            answer(&Answer::Refused(format!(
                "Unable to start managed bash: {error}"
            )));
            return Ok(());
        }
    };
    let pid = child
        .id()
        .context("the started command has no process id")?;
    // Without a record, a daemon that finds this supervisor gone reports a stop
    // that is not proved. The job itself goes on.
    if let Some(leader) = Leader::of(pid) {
        let _ = record.write(leader);
    }
    answer(&Answer::Started);

    let group = ProcessGroup::led_by(pid).context("the process id is not valid")?;
    let stdout = child.stdout.take().context("stdout was not captured")?;
    let stderr = child.stderr.take().context("stderr was not captured")?;
    let ceiling = launch.output_ceiling;
    let stdout = tokio::spawn(copy(stdout, directory.clone(), Stream::Stdout, ceiling));
    let stderr = tokio::spawn(copy(stderr, directory.clone(), Stream::Stderr, ceiling));

    // An exit wins: a stop that arrives after it changes nothing.
    let end = tokio::select! {
        biased;
        status = child.wait() => End::Exited(status?),
        () = stop(&mut control) => End::Stopped,
        () = lifetime(launch.start.lifetime_ms) => End::Expired,
    };
    let deadline = Instant::now() + STOP_BUDGET;
    let status = match end {
        End::Exited(status) => Some(status),
        End::Stopped | End::Expired => {
            group.kill();
            timeout_at(deadline, child.wait()).await.ok().transpose()?
        }
    };
    let proved = status.is_some() && group.clear(deadline).await;
    let settlement = settlement(end, status.filter(|_| proved), now_ms());
    let (stdout_truncated, stderr_truncated) = tokio::join!(
        finish(stdout, directory, Stream::Stdout),
        finish(stderr, directory, Stream::Stderr),
    );
    let mut status = directory.describe(&launch.start, settlement);
    // The marks in the directory can be missing after a full disk.
    status.stdout_truncated |= stdout_truncated;
    status.stderr_truncated |= stderr_truncated;
    // The result is there before the lock is free, so a daemon that gets the
    // lock finds it.
    directory.record(&status)?;
    Ok(())
}

fn command(launch: &Launch) -> Command {
    let mut command = Command::new("bash");
    command
        .args(["-c", &launch.start.command])
        .current_dir(&launch.start.cwd)
        .env_clear()
        .envs(&launch.env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    command
}

/// The daemon can be gone, and then no one needs the answer.
fn answer(answer: &Answer) {
    if let Ok(mut line) = serde_json::to_vec(answer) {
        line.push(b'\n');
        let mut stdout = std::io::stdout();
        let _ = stdout.write_all(&line).and_then(|()| stdout.flush());
    }
}

/// Asks the pipe itself: tokio does not know it as readable before its first poll.
fn stop_is_waiting(control: &pipe::Receiver) -> bool {
    rustix::io::read(control, &mut [0; 1]).is_ok_and(|count| count > 0)
}

async fn stop(control: &mut pipe::Receiver) {
    if control.read_u8().await.is_err() {
        std::future::pending::<()>().await;
    }
}

async fn lifetime(milliseconds: u64) {
    if milliseconds == 0 {
        std::future::pending::<()>().await;
    }
    sleep(Duration::from_millis(milliseconds)).await;
}

/// The result of the job. `proved` is the exit status of the command, when its
/// process group is proved empty.
fn settlement(end: End, proved: Option<ExitStatus>, ended_at_ms: u64) -> Settlement {
    let killed = !matches!(end, End::Exited(_));
    let Some(status) = proved else {
        return Settlement {
            state: JobState::Lost,
            ended_at_ms,
            exit_code: None,
            signal: killed.then(|| signal_name(SIGKILL)),
            lost_cause: Some(LostCause::CancelUnproved),
        };
    };
    // No process survives SIGKILL to exit in another way, so another status is
    // from a command that ended before the kill.
    let sigkilled = status.signal() == Some(SIGKILL);
    let state = match end {
        End::Stopped if sigkilled => JobState::Cancelled,
        End::Expired if sigkilled => JobState::TimedOut,
        End::Exited(_) | End::Stopped | End::Expired => {
            if status.success() {
                JobState::Succeeded
            } else {
                JobState::Failed
            }
        }
    };
    Settlement {
        state,
        ended_at_ms,
        exit_code: status.code(),
        signal: status.signal().map(signal_name),
        lost_cause: None,
    }
}

/// Appends a stream to its file, and says whether output is missing there. At the
/// ceiling, or when a write fails, it keeps reading and drops the rest: the
/// command does not block, and a full disk does not end it. The write is
/// blocking: a thread pool for it would cost each job more memory than a stop
/// that waits for the disk.
async fn copy(
    mut source: impl AsyncRead + Unpin,
    directory: JobDirectory,
    stream: Stream,
    ceiling: u64,
) -> std::io::Result<bool> {
    let mut file: File = OpenOptions::new()
        .append(true)
        .open(directory.output_path(stream))?;
    let mut room = ceiling;
    let mut truncated = false;
    let mut buffer = [0; 16 * 1024];
    loop {
        let count = source.read(&mut buffer).await?;
        if count == 0 {
            return Ok(truncated);
        }
        let keep = count.min(usize::try_from(room).unwrap_or(usize::MAX));
        let written = file.write_all(&buffer[..keep]).is_ok();
        room = if written { room - keep as u64 } else { 0 };
        if !truncated && (!written || keep < count) {
            truncated = true;
            let _ = directory.mark_truncated(stream);
        }
    }
}

/// Says whether output is missing. A process that left the group can hold the
/// pipe open, and then it is.
async fn finish(
    mut copy: JoinHandle<std::io::Result<bool>>,
    directory: &JobDirectory,
    stream: Stream,
) -> bool {
    if let Ok(Ok(Ok(truncated))) = timeout(STOP_BUDGET, &mut copy).await {
        return truncated;
    }
    copy.abort();
    let _ = directory.mark_truncated(stream);
    true
}

fn signal_name(signal: i32) -> String {
    let name = match signal {
        1 => "HUP",
        2 => "INT",
        3 => "QUIT",
        4 => "ILL",
        6 => "ABRT",
        9 => "KILL",
        11 => "SEGV",
        13 => "PIPE",
        14 => "ALRM",
        15 => "TERM",
        _ => return format!("SIG{signal}"),
    };
    format!("SIG{name}")
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXIT_0: i32 = 0;
    const EXIT_3: i32 = 3 << 8;

    fn settle(end: End, wait_status: Option<i32>) -> Settlement {
        settlement(end, wait_status.map(ExitStatus::from_raw), 7)
    }

    fn expected(state: JobState, exit_code: Option<i32>, signal: Option<&str>) -> Settlement {
        Settlement {
            state,
            ended_at_ms: 7,
            exit_code,
            signal: signal.map(str::to_owned),
            lost_cause: (state == JobState::Lost).then_some(LostCause::CancelUnproved),
        }
    }

    #[tokio::test]
    async fn a_full_disk_does_not_end_the_command() {
        let root = std::env::temp_dir().join(format!("machine-jobs-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        std::os::unix::fs::symlink("/dev/full", root.join("stdout")).unwrap();
        std::fs::write(root.join("stderr"), "").unwrap();
        // No mark can replace a directory.
        std::fs::create_dir(root.join("truncated.json")).unwrap();
        let directory = JobDirectory::at(root.clone());

        // The end of the source is reached, so the pipe of a command stays open.
        let output = vec![b'x'; 64 * 1024];
        for (stream, ceiling, kept) in [(Stream::Stdout, 1 << 20, 0), (Stream::Stderr, 8, 8)] {
            let copy = copy(&output[..], directory.clone(), stream, ceiling);
            assert!(Box::pin(copy).await.unwrap());
            assert_eq!(directory.output_bytes(stream), kept);
        }
        let whole = copy(&output[..8], directory.clone(), Stream::Stderr, 8);
        assert!(!Box::pin(whole).await.unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_exit_decides_the_result() {
        for (status, wanted) in [
            (EXIT_0, expected(JobState::Succeeded, Some(0), None)),
            (EXIT_3, expected(JobState::Failed, Some(3), None)),
            (15, expected(JobState::Failed, None, Some("SIGTERM"))),
            (SIGKILL, expected(JobState::Failed, None, Some("SIGKILL"))),
        ] {
            let end = End::Exited(ExitStatus::from_raw(status));
            assert_eq!(settle(end, Some(status)), wanted);
        }
        let end = End::Exited(ExitStatus::from_raw(EXIT_0));
        assert_eq!(settle(end, None), expected(JobState::Lost, None, None));
    }

    #[test]
    fn a_kill_decides_the_result_unless_the_command_ended_first() {
        for (end, state) in [
            (End::Stopped, JobState::Cancelled),
            (End::Expired, JobState::TimedOut),
        ] {
            assert_eq!(
                settle(end, Some(SIGKILL)),
                expected(state, None, Some("SIGKILL"))
            );
            assert_eq!(
                settle(end, Some(EXIT_3)),
                expected(JobState::Failed, Some(3), None)
            );
            assert_eq!(
                settle(end, None),
                expected(JobState::Lost, None, Some("SIGKILL"))
            );
        }
    }

    #[test]
    fn signals_have_their_names() {
        for (signal, name) in [
            (1, "SIGHUP"),
            (2, "SIGINT"),
            (3, "SIGQUIT"),
            (4, "SIGILL"),
            (6, "SIGABRT"),
            (9, "SIGKILL"),
            (11, "SIGSEGV"),
            (13, "SIGPIPE"),
            (14, "SIGALRM"),
            (15, "SIGTERM"),
            (31, "SIG31"),
        ] {
            assert_eq!(signal_name(signal), name);
        }
    }
}
