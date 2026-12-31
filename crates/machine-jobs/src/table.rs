//! The jobs that this daemon knows: how it starts them, takes them over from an
//! earlier daemon, stops them, and learns their results.

use std::{collections::HashMap, fs, io::ErrorKind, path::Path, sync::Arc, time::Duration};

use machine_core::refusal;
use machine_protocol::v1::{Job, JobState, LostCause, Output};
use prost_types::{Duration as ProtoDuration, Timestamp};
use tokio::{
    sync::{Mutex, broadcast, watch},
    time::{Instant, sleep},
};
use tonic::Status;

use crate::{
    launch::{Answer, Launch, launch},
    store::{JobDirectory, Settlement, StoredJob, StoredStatus, Stream, Supervisor},
};

/// How long a stop waits for the result of the supervisor.
const STOP_WAIT: Duration = Duration::from_secs(1);
const STOP_POLL: Duration = Duration::from_millis(5);

/// What came of a start: `None` until it is known.
type StartResult = Option<Result<(), Status>>;

struct Entry {
    start: StoredJob,
    status: Option<StoredStatus>,
    directory: JobDirectory,
    started: watch::Receiver<StartResult>,
}

struct State {
    entries: HashMap<String, Entry>,
    changes: broadcast::Sender<Job>,
}

impl State {
    fn owned(&self, id: &str, owner: &str) -> Result<&Entry, Status> {
        self.entries
            .get(id)
            .filter(|entry| entry.start.owner == owner)
            .ok_or_else(refusal::job_not_found)
    }

    fn running(&self) -> usize {
        self.entries
            .values()
            .filter(|entry| entry.status.is_none())
            .count()
    }

    fn publish(&self, id: &str) -> Option<Job> {
        let job = self.entries.get(id).map(job_record)?;
        let _ = self.changes.send(job.clone());
        Some(job)
    }

    /// Settles a running job with the result in its directory, or with `lost`
    /// when it has none.
    fn settle(&mut self, id: &str, lost_cause: Option<LostCause>) {
        if let Some(entry) = self.entries.get_mut(id)
            && entry.status.is_none()
        {
            entry.status = Some(result(&entry.directory, &entry.start, lost_cause));
            self.publish(id);
        }
    }
}

/// A shared handle on the table. No method holds its lock while it waits for a
/// supervisor.
#[derive(Clone)]
pub struct Table(Arc<Mutex<State>>);

impl Table {
    /// Reads every job directory and takes over the jobs that have no result.
    pub fn open(root: &Path) -> std::io::Result<Self> {
        let boot_id = machine_core::facts::boot_id();
        let mut entries = HashMap::new();
        let mut supervised = Vec::new();
        for item in fs::read_dir(root)? {
            let item = item?;
            if !item.file_type()?.is_dir() {
                continue;
            }
            let directory = JobDirectory::at(item.path());
            let start = match directory.start() {
                Ok(start) => start,
                Err(error) if error.kind() == ErrorKind::NotFound => {
                    directory.discard();
                    continue;
                }
                Err(_) => continue,
            };
            let status = match take_over(&directory, &start, &boot_id) {
                Ok(status) => status,
                Err(error) => {
                    tracing::error!(job_id = start.job_id, %error, "Unable to read the job lock");
                    continue;
                }
            };
            // After an unproved stop the command can go on, and only its
            // supervisor watches it. A reboot ended both.
            let unproved = status.as_ref().is_some_and(StoredStatus::is_unproved);
            if status.is_none() || (unproved && start.boot_id == boot_id) {
                supervised.push((start.job_id.clone(), directory.clone()));
            }
            entries.insert(
                start.job_id.clone(),
                Entry {
                    start,
                    status,
                    directory,
                    started: watch::channel(Some(Ok(()))).1,
                },
            );
        }
        let (changes, _) = broadcast::channel(1024);
        let table = Self(Arc::new(Mutex::new(State { entries, changes })));
        for (id, directory) in supervised {
            table.await_supervisor_end(id, directory);
        }
        Ok(table)
    }

    pub async fn job(&self, id: &str, owner: &str) -> Result<Job, Status> {
        self.0.lock().await.owned(id, owner).map(job_record)
    }

    pub async fn directory(&self, id: &str, owner: &str) -> Result<JobDirectory, Status> {
        let state = self.0.lock().await;
        state.owned(id, owner).map(|entry| entry.directory.clone())
    }

    /// Every job, and how many of them run.
    pub async fn jobs(&self) -> (Vec<Job>, usize) {
        let state = self.0.lock().await;
        let jobs = state.entries.values().map(job_record).collect();
        (jobs, state.running())
    }

    /// Every job, and each later change.
    pub async fn subscribe(&self) -> (Vec<Job>, broadcast::Receiver<Job>) {
        let state = self.0.lock().await;
        let jobs = state.entries.values().map(job_record).collect();
        (jobs, state.changes.subscribe())
    }

    /// What came of the start of a known job id, once that start has its answer.
    /// `None` for an unknown id.
    pub async fn known_start(&self, id: &str) -> Option<Result<Job, Status>> {
        let mut started = self.0.lock().await.entries.get(id)?.started.clone();
        let refused = started
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|result| result.clone()?.err());
        if let Some(refused) = refused {
            return Some(Err(refused));
        }
        let state = self.0.lock().await;
        Some(
            state
                .entries
                .get(id)
                .map(job_record)
                .ok_or_else(refusal::job_not_found),
        )
    }

    /// Starts a job, or answers for the one that has this id already.
    pub async fn start(&self, root: &Path, limit: u32, job: Launch) -> Result<Job, Status> {
        let id = job.start.job_id.clone();
        let Some((directory, started)) = self.reserve(root, limit, &job.start).await? else {
            return self
                .known_start(&id)
                .await
                .unwrap_or_else(|| Err(refusal::job_not_found()));
        };
        // A task of its own: a client that goes away must not leave a job that
        // no one waits for.
        let table = self.clone();
        tokio::spawn(async move { table.supervise(directory, &job, &started).await })
            .await
            .map_err(|error| Status::internal(format!("Job start task failed: {error}")))?
    }

    /// Makes the directory and the entry. From here on a stop finds the job, a
    /// second start waits, and the job counts toward the limit.
    async fn reserve(
        &self,
        root: &Path,
        limit: u32,
        start: &StoredJob,
    ) -> Result<Option<(JobDirectory, watch::Sender<StartResult>)>, Status> {
        let mut state = self.0.lock().await;
        if state.entries.contains_key(&start.job_id) {
            return Ok(None);
        }
        if state.running() >= limit as usize {
            return Err(refusal::job_limit(limit));
        }
        let directory = JobDirectory::create(root, start)
            .map_err(|error| Status::internal(error.to_string()))?;
        let (sender, started) = watch::channel(None);
        state.entries.insert(
            start.job_id.clone(),
            Entry {
                start: start.clone(),
                status: None,
                directory: directory.clone(),
                started,
            },
        );
        drop(state);
        Ok(Some((directory, sender)))
    }

    async fn supervise(
        &self,
        directory: JobDirectory,
        job: &Launch,
        started: &watch::Sender<StartResult>,
    ) -> Result<Job, Status> {
        let id = &job.start.job_id;
        let answer = launch(&directory, job).await;
        let mut state = self.0.lock().await;
        if let Some(Answer::Refused(message)) = answer {
            state.entries.remove(id);
            directory.discard();
            let refused = Status::unavailable(message);
            started.send_replace(Some(Err(refused.clone())));
            return Err(refused);
        }
        started.send_replace(Some(Ok(())));
        // A stop that was not proved can have settled the job, and a delete can
        // have removed it.
        let job = state.publish(id).ok_or_else(refusal::job_not_found)?;
        drop(state);
        // Only now: before the answer, a free lock can belong to a supervisor
        // that does not have it yet.
        self.await_supervisor_end(id.clone(), directory);
        Ok(job)
    }

    /// Settles the job when its supervisor ends. The wait has a thread of its
    /// own, because the end of the daemon waits for the threads of the runtime.
    fn await_supervisor_end(&self, id: String, directory: JobDirectory) {
        let table = self.clone();
        let job_id = id.clone();
        let spawned = std::thread::Builder::new()
            .name("job-supervisor".into())
            .spawn(move || match directory.wait_for_supervisor_end() {
                // The lock stays taken until the result is written, so a
                // supervisor that is late finds it and starts nothing.
                Ok(_lock) => {
                    let cause = orphan_cause(&directory);
                    table.0.blocking_lock().settle(&id, cause);
                }
                // A delete removed the lock of a job that is settled.
                Err(error) => {
                    tracing::warn!(job_id = id, %error, "Unable to wait for a supervisor");
                }
            });
        if let Err(error) = spawned {
            tracing::error!(job_id, %error, "Unable to watch a supervisor; the next daemon does");
        }
    }

    /// Stops a job and answers with its result.
    ///
    /// 1. The byte goes into the pipe as soon as a supervisor has it open. Until
    ///    then the supervisor is still starting, or it is gone and the job
    ///    settles without a stop.
    /// 2. The supervisor writes the result and ends, which settles the job.
    /// 3. Without a result in time the stop is not proved, and the job is `lost`.
    pub async fn stop(&self, id: &str, owner: &str) -> Result<Job, Status> {
        let directory = self.directory(id, owner).await?;
        let deadline = Instant::now() + STOP_WAIT;
        let mut delivered = false;
        loop {
            let job = self.job(id, owner).await?;
            if job.state != JobState::Running as i32 {
                return Ok(job);
            }
            if Instant::now() >= deadline {
                break;
            }
            delivered = delivered || directory.request_stop();
            sleep(STOP_POLL).await;
        }
        let mut state = self.0.lock().await;
        state.settle(id, Some(LostCause::CancelUnproved));
        if !delivered {
            // A supervisor that did not see this result opened the pipe before
            // it was written, so the stop reaches it now.
            directory.request_stop();
        }
        state.owned(id, owner).map(job_record)
    }

    pub async fn delete(&self, id: &str, owner: &str) -> Result<(), Status> {
        let mut state = self.0.lock().await;
        let entry = state.owned(id, owner)?;
        if entry.status.is_none() {
            return Err(refusal::job_running());
        }
        entry
            .directory
            .delete()
            .map_err(|error| Status::internal(error.to_string()))?;
        state.entries.remove(id);
        Ok(())
    }
}

/// The result of a job from an earlier daemon, or `None` while its supervisor is
/// alive.
fn take_over(
    directory: &JobDirectory,
    start: &StoredJob,
    boot_id: &str,
) -> std::io::Result<Option<StoredStatus>> {
    // The lock comes before the result. The supervisor writes the result first,
    // so a free lock without one means that no result will come. The shared lock
    // stays taken until `lost` is written.
    let supervisor = match directory.status() {
        Some(status) => return Ok(Some(status)),
        None => directory.supervisor()?,
    };
    let had_supervisor = match &supervisor {
        Supervisor::Alive => return Ok(None),
        Supervisor::Ended(_lock) => true,
        Supervisor::Never => false,
    };
    let cause = match (had_supervisor, start.boot_id == boot_id) {
        (_, false) => Some(LostCause::MachineRebooted),
        (false, true) => Some(LostCause::DaemonRestarted),
        (true, true) => orphan_cause(directory),
    };
    Ok(Some(result(directory, start, cause)))
}

/// Why a job is lost whose supervisor ended without a result. The command can go
/// on then, so this ends it. A group that is not proved empty is a stop that is
/// not proved, and the installation does not delete its Chat. An unproved result
/// stays, but it does not keep the command.
fn orphan_cause(directory: &JobDirectory) -> Option<LostCause> {
    let proved = directory
        .status()
        .is_some_and(|status| !status.is_unproved());
    let gone = proved || directory.end_orphan();
    (!gone).then_some(LostCause::CancelUnproved)
}

/// The result in the directory. When there is none, `lost` becomes the result.
fn result(
    directory: &JobDirectory,
    start: &StoredJob,
    lost_cause: Option<LostCause>,
) -> StoredStatus {
    directory.status().unwrap_or_else(|| {
        let lost = directory.describe(start, Settlement::lost(lost_cause));
        if let Err(error) = directory.record(&lost) {
            tracing::error!(job_id = start.job_id, %error, "Unable to persist a lost job");
        }
        // The supervisor can have been first.
        directory.status().unwrap_or(lost)
    })
}

fn job_record(entry: &Entry) -> Job {
    let status = entry.status.as_ref();
    let (stdout, stderr) = status.map_or_else(
        || {
            let truncation = entry.directory.truncation();
            let output = |stream, truncated| Output {
                bytes: entry.directory.output_bytes(stream),
                truncated,
            };
            (
                output(Stream::Stdout, truncation.stdout),
                output(Stream::Stderr, truncation.stderr),
            )
        },
        |status| {
            let output = |bytes, truncated| Output { bytes, truncated };
            (
                output(status.stdout_bytes, status.stdout_truncated),
                output(status.stderr_bytes, status.stderr_truncated),
            )
        },
    );
    Job {
        id: entry.start.job_id.clone(),
        owner: entry.start.owner.clone(),
        state: status.map_or(JobState::Running as i32, |status| status.state),
        created_at: Some(timestamp(entry.start.started_at_ms)),
        ended_at: status.map(|status| timestamp(status.ended_at_ms)),
        timeout: (entry.start.lifetime_ms != 0).then(|| ProtoDuration {
            seconds: i64::try_from(entry.start.lifetime_ms / 1000).unwrap_or(i64::MAX),
            nanos: i32::try_from((entry.start.lifetime_ms % 1000) * 1_000_000).unwrap_or(i32::MAX),
        }),
        exit_code: status.and_then(|status| status.exit_code),
        signal: status.and_then(|status| status.signal.clone()),
        stdout: Some(stdout),
        stderr: Some(stderr),
        lost_cause: status
            .and_then(|status| status.lost_cause)
            .unwrap_or(LostCause::Unspecified as i32),
    }
}

fn timestamp(milliseconds: u64) -> Timestamp {
    machine_core::time::timestamp(std::time::UNIX_EPOCH + Duration::from_millis(milliseconds))
}
