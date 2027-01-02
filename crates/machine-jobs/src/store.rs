//! The directory of one job. It is all that the daemon and a supervisor share,
//! and either can be older than the other: a new field in a file is optional.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use machine_protocol::v1::{JobState, LostCause};
use rustix::fs::{FlockOperation, OFlags, flock};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tokio::net::unix::pipe;

use crate::group::Leader;

const START: &str = "job.json";
const STATUS: &str = "status.json";
const TRUNCATION: &str = "truncated.json";
const LOCK: &str = "supervisor.lock";
const CONTROL: &str = "control";
const PROCESS: &str = "process.json";

/// What the installation asked for. Daemons from before the supervisors also
/// stored a `pid`, which nothing reads.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredJob {
    pub job_id: String,
    pub owner: String,
    pub command: String,
    pub cwd: String,
    pub started_at_ms: u64,
    pub boot_id: String,
    pub lifetime_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredStatus {
    pub state: i32,
    pub ended_at_ms: u64,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub stdout_bytes: u64,
    pub stderr_bytes: u64,
    pub wall_time_ms: u64,
    pub stdout_truncated: bool,
    pub stderr_truncated: bool,
    pub lost_cause: Option<i32>,
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
pub struct Truncation {
    pub stdout: bool,
    pub stderr: bool,
}

impl StoredStatus {
    /// Whether the command can go on although the job has this result.
    pub fn is_unproved(&self) -> bool {
        self.lost_cause == Some(LostCause::CancelUnproved as i32)
    }
}

/// How a job ended, before its output is measured.
#[derive(Debug, PartialEq, Eq)]
pub struct Settlement {
    pub state: JobState,
    pub ended_at_ms: u64,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub lost_cause: Option<LostCause>,
}

impl Settlement {
    pub fn lost(lost_cause: Option<LostCause>) -> Self {
        Self {
            state: JobState::Lost,
            ended_at_ms: crate::now_ms(),
            exit_code: None,
            signal: None,
            lost_cause,
        }
    }
}

#[derive(Clone, Copy)]
pub enum Stream {
    Stdout,
    Stderr,
}

impl Stream {
    const fn name(self) -> &'static str {
        match self {
            Self::Stdout => "stdout",
            Self::Stderr => "stderr",
        }
    }
}

/// What the lock says about the supervisor of a job.
pub enum Supervisor {
    Alive,
    /// The shared lock. While it is held, no supervisor can start the command.
    Ended(File),
    /// The job is from a daemon that had no supervisors.
    Never,
}

/// The place for the process of the command.
pub struct CommandRecord(File);

impl CommandRecord {
    pub fn write(mut self, leader: Leader) -> io::Result<()> {
        self.0.write_all(&serde_json::to_vec(&leader)?)
    }
}

#[derive(Clone)]
pub struct JobDirectory(PathBuf);

impl JobDirectory {
    pub const fn at(path: PathBuf) -> Self {
        Self(path)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn create(root: &Path, start: &StoredJob) -> io::Result<Self> {
        let directory = Self(root.join(&start.job_id));
        fs::DirBuilder::new().mode(0o700).create(&directory.0)?;
        if let Err(error) = directory.fill(start) {
            directory.discard();
            return Err(error);
        }
        Ok(directory)
    }

    /// `job.json` is last. A daemon that starts takes a directory without it for
    /// an incomplete one, and a job without a lock for one that never had a
    /// supervisor.
    fn fill(&self, start: &StoredJob) -> io::Result<()> {
        for name in [Stream::Stdout.name(), Stream::Stderr.name(), LOCK] {
            File::create_new(self.0.join(name))?;
        }
        make_pipe(&self.0.join(CONTROL))?;
        let temporary = self.write_temporary(START, start)?;
        fs::rename(temporary, self.0.join(START))
    }

    /// Removes a settled job. `job.json` goes first: without it a supervisor
    /// that did not start its command yet never does, and the next daemon
    /// removes what an interrupted delete left.
    pub fn delete(&self) -> io::Result<()> {
        match fs::remove_file(self.0.join(START)) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(error),
            _ => self.discard(),
        }
        Ok(())
    }

    /// Removes a directory that no one can take for a job any more.
    pub fn discard(&self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            tracing::warn!(directory = %self.0.display(), %error, "Unable to remove a job directory");
        }
    }

    pub fn start(&self) -> io::Result<StoredJob> {
        self.read(START)
    }

    pub fn status(&self) -> Option<StoredStatus> {
        self.read(STATUS).ok()
    }

    /// Whether a supervisor may start the command. The order matters: a delete
    /// removes `job.json` before the result, so a job that was `lost` and is now
    /// deleted fails one of the two checks.
    pub fn awaits_command(&self) -> io::Result<bool> {
        Ok(!self.0.join(STATUS).try_exists()? && self.0.join(START).try_exists()?)
    }

    pub fn describe(&self, start: &StoredJob, settlement: Settlement) -> StoredStatus {
        let truncation = self.truncation();
        StoredStatus {
            state: settlement.state as i32,
            ended_at_ms: settlement.ended_at_ms,
            exit_code: settlement.exit_code,
            signal: settlement.signal,
            stdout_bytes: self.output_bytes(Stream::Stdout),
            stderr_bytes: self.output_bytes(Stream::Stderr),
            wall_time_ms: settlement.ended_at_ms.saturating_sub(start.started_at_ms),
            stdout_truncated: truncation.stdout,
            stderr_truncated: truncation.stderr,
            lost_cause: settlement.lost_cause.map(|cause| cause as i32),
        }
    }

    /// Writes the result, unless the job has one: the first result stays. A hard
    /// link fails on an existing name, where a rename replaces it.
    pub fn record(&self, status: &StoredStatus) -> io::Result<()> {
        let temporary = self.write_temporary(STATUS, status)?;
        let linked = fs::hard_link(&temporary, self.0.join(STATUS));
        let _ = fs::remove_file(temporary);
        match linked {
            Err(error) if error.kind() != ErrorKind::AlreadyExists => Err(error),
            _ => Ok(()),
        }
    }

    /// The supervisor makes this file before it starts the command and writes the
    /// process into it afterwards. An empty file thus means that a command can
    /// be there which no one can name.
    pub fn expect_command(&self) -> io::Result<CommandRecord> {
        File::create_new(self.0.join(PROCESS)).map(CommandRecord)
    }

    /// Takes the file back when the command did not start.
    pub fn expect_no_command(&self) -> io::Result<()> {
        fs::remove_file(self.0.join(PROCESS))
    }

    /// Ends the command of a supervisor that is gone, and says whether nothing
    /// of its process group is left.
    pub fn end_orphan(&self) -> bool {
        match self.read::<Leader>(PROCESS) {
            Ok(leader) => leader.end_orphan(),
            // No file: the command never started.
            Err(error) => error.kind() == ErrorKind::NotFound,
        }
    }

    pub fn truncation(&self) -> Truncation {
        self.read(TRUNCATION).unwrap_or_default()
    }

    /// Only the supervisor calls this, from its one thread.
    pub fn mark_truncated(&self, stream: Stream) -> io::Result<()> {
        let mut truncation = self.truncation();
        match stream {
            Stream::Stdout => truncation.stdout = true,
            Stream::Stderr => truncation.stderr = true,
        }
        let temporary = self.write_temporary(TRUNCATION, &truncation)?;
        fs::rename(temporary, self.0.join(TRUNCATION))
    }

    pub fn output_path(&self, stream: Stream) -> PathBuf {
        self.0.join(stream.name())
    }

    pub fn output_bytes(&self, stream: Stream) -> u64 {
        fs::metadata(self.output_path(stream)).map_or(0, |metadata| metadata.len())
    }

    /// The lock of the supervisor. It waits while a daemon writes `lost`.
    pub fn lock_for_supervisor(&self) -> io::Result<File> {
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .open(self.0.join(LOCK))?;
        rustix::io::retry_on_intr(|| flock(&lock, FlockOperation::LockExclusive))?;
        Ok(lock)
    }

    /// A daemon only takes the lock as shared, so another check never takes a
    /// waiting daemon for a supervisor.
    pub fn supervisor(&self) -> io::Result<Supervisor> {
        let lock = match File::open(self.0.join(LOCK)) {
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Supervisor::Never),
            lock => lock?,
        };
        match rustix::io::retry_on_intr(|| flock(&lock, FlockOperation::NonBlockingLockShared)) {
            Ok(()) => Ok(Supervisor::Ended(lock)),
            Err(rustix::io::Errno::WOULDBLOCK) => Ok(Supervisor::Alive),
            Err(error) => Err(error.into()),
        }
    }

    /// Blocks its thread until no supervisor is left, and keeps one from starting.
    pub fn wait_for_supervisor_end(&self) -> io::Result<File> {
        let lock = File::open(self.0.join(LOCK))?;
        rustix::io::retry_on_intr(|| flock(&lock, FlockOperation::LockShared))?;
        Ok(lock)
    }

    /// The supervisor's end of the pipe. It is open for writing too, so the
    /// supervisor never reads an end of file.
    #[cfg(target_os = "linux")]
    pub fn control(&self) -> io::Result<pipe::Receiver> {
        pipe::OpenOptions::new()
            .read_write(true)
            .open_receiver(self.0.join(CONTROL))
    }
    #[cfg(not(target_os = "linux"))]
    pub fn control(&self) -> io::Result<pipe::Receiver> {
        pipe::OpenOptions::new().open_receiver(self.0.join(CONTROL))
    }

    /// Puts one byte into the pipe and says whether a stop is in it now. The
    /// open fails while no supervisor has the pipe open. A full pipe holds a
    /// stop already.
    pub fn request_stop(&self) -> bool {
        OpenOptions::new()
            .write(true)
            .custom_flags(OFlags::NONBLOCK.bits().cast_signed())
            .open(self.0.join(CONTROL))
            .and_then(|mut control| control.write_all(b"s"))
            .map_or_else(|error| error.kind() == ErrorKind::WouldBlock, |()| true)
    }

    fn read<T: DeserializeOwned>(&self, name: &str) -> io::Result<T> {
        Ok(serde_json::from_slice(&fs::read(self.0.join(name))?)?)
    }

    fn write_temporary(&self, name: &str, value: &impl Serialize) -> io::Result<PathBuf> {
        let temporary = self.0.join(format!(
            "{name}.{}.{}.tmp",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |duration| duration.as_nanos())
        ));
        let mut file = File::create_new(&temporary)?;
        file.write_all(&serde_json::to_vec(value)?)?;
        file.sync_all()?;
        Ok(temporary)
    }
}

#[cfg(target_os = "linux")]
fn make_pipe(path: &Path) -> io::Result<()> {
    use rustix::fs::{CWD, Mode, mkfifoat};
    mkfifoat(CWD, path, Mode::RUSR | Mode::WUSR)?;
    Ok(())
}
#[cfg(not(target_os = "linux"))]
fn make_pipe(_: &Path) -> io::Result<()> {
    Err(ErrorKind::Unsupported.into())
}
