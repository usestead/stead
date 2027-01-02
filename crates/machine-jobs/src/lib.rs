//! `JobService`: every command runs as a job with output files on disk.
//!
//! A supervisor process owns each job ([`supervise`]). The daemon starts it,
//! reads the files that it writes, and asks it to stop. Between the two are only
//! the job directory, its lock, and its pipe, so a job outlives its daemon.

mod group;
mod launch;
mod service;
mod store;
mod supervisor;
mod table;

pub use service::{JOBS_DIRECTORY, Jobs, service};
pub use supervisor::supervise;

use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use store::{JobDirectory, Supervisor};

/// How long a stop waits for each proof: an empty process group, closed pipes.
const STOP_BUDGET: Duration = Duration::from_millis(250);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

/// Whether the job goes on when the daemon ends. It does not while its supervisor
/// is still starting, and never for a job from before the supervisors.
pub fn outlives_daemon(state_dir: &Path, job_id: &str) -> bool {
    let directory = JobDirectory::at(state_dir.join(JOBS_DIRECTORY).join(job_id));
    matches!(directory.supervisor(), Ok(Supervisor::Alive))
}
