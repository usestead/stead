//! Calls and observations that the job tests share.

use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::Duration,
};

use machine_protocol::v1::{
    CancelJobRequest, CreateJobRequest, Job, JobState, ListJobsRequest, OutputStream,
    ReadOutputRequest, create_job_response, job_service_client::JobServiceClient,
};
use rustix::{
    fs::{FlockOperation, OFlags, flock},
    process::{Pid, Signal},
};
use tokio::time::timeout;
use tonic::transport::Channel;

use super::Machine;

pub type Client = JobServiceClient<Channel>;

pub const OWNER: &str = "owner-a";

/// Makes a command report its process group and its supervisor as the first line.
pub const REPORT_IDS: &str = "echo $$ $PPID; ";

pub fn request(id: &str, command: &str) -> CreateJobRequest {
    CreateJobRequest {
        job_id: id.into(),
        owner: OWNER.into(),
        command: command.into(),
        cwd: None,
        env: HashMap::new(),
        timeout: None,
    }
}

pub async fn create(client: &mut Client, id: &str, command: &str) -> Job {
    match start(client, request(id, command)).await {
        create_job_response::Result::Job(job) => job,
        create_job_response::Result::Failure(failure) => panic!("unexpected failure: {failure:?}"),
    }
}

pub async fn start(client: &mut Client, request: CreateJobRequest) -> create_job_response::Result {
    let response = client.create_job(request).await.unwrap();
    response.into_inner().result.unwrap()
}

pub async fn find(client: &mut Client, id: &str) -> Option<Job> {
    let list = client.list_jobs(ListJobsRequest {}).await.unwrap();
    list.into_inner().jobs.into_iter().find(|job| job.id == id)
}

pub async fn wait_settled(client: &mut Client, id: &str) -> Job {
    until("the job to settle", async || {
        find(client, id)
            .await
            .filter(|job| job.state != JobState::Running as i32)
    })
    .await
}

pub async fn cancel(client: &mut Client, id: &str) -> Job {
    let request = CancelJobRequest {
        request_id: String::new(),
        job_id: id.into(),
        owner: OWNER.into(),
    };
    let response = client.cancel_job(request).await.unwrap();
    response.into_inner().job.unwrap()
}

/// The stdout of a job, as the installation reads it.
pub async fn stdout(client: &mut Client, id: &str) -> String {
    let request = ReadOutputRequest {
        job_id: id.into(),
        owner: OWNER.into(),
        stream: OutputStream::Stdout as i32,
        offset: 0,
        limit: 0,
    };
    let mut chunks = client.read_output(request).await.unwrap().into_inner();
    let mut bytes = Vec::new();
    while let Some(chunk) = chunks.message().await.unwrap() {
        bytes.extend(chunk.data);
    }
    String::from_utf8(bytes).unwrap()
}

/// Polls until the probe answers, for at most ten seconds.
pub async fn until<T>(what: &str, mut probe: impl AsyncFnMut() -> Option<T>) -> T {
    timeout(Duration::from_secs(10), async {
        loop {
            if let Some(value) = probe().await {
                return value;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting for {what}"))
}

/// The processes of a job whose command starts with [`REPORT_IDS`].
#[derive(Clone, Copy)]
pub struct Processes {
    pub group: Pid,
    pub supervisor: Pid,
}

impl Processes {
    pub async fn of(machine: &Machine, id: &str) -> Self {
        let output = machine.job_dir(id).join("stdout");
        until("the command to report its processes", async || {
            let text = std::fs::read_to_string(&output).unwrap();
            let (line, _) = text.split_once('\n')?;
            let (group, supervisor) = line.split_once(' ').unwrap();
            let pid = |text: &str| Pid::from_raw(text.parse().unwrap()).unwrap();
            Some(Self {
                group: pid(group),
                supervisor: pid(supervisor),
            })
        })
        .await
    }

    pub fn group_is_empty(self) -> bool {
        rustix::process::test_kill_process_group(self.group)
            .is_err_and(|error| error == rustix::io::Errno::SRCH)
    }

    pub fn signal_supervisor(self, signal: Signal) {
        rustix::process::kill_process(self.supervisor, signal).unwrap();
    }

    pub fn kill_group(self) {
        rustix::process::kill_process_group(self.group, Signal::KILL).unwrap();
    }
}

/// Whether a shared lock is free, and the lock when it is.
pub fn try_shared_lock(path: &Path) -> Option<File> {
    let lock = File::open(path).ok()?;
    flock(&lock, FlockOperation::NonBlockingLockShared).ok()?;
    Some(lock)
}

/// Opens the write end of a pipe that a supervisor has open.
pub fn open_control(path: &Path) -> Option<File> {
    OpenOptions::new()
        .write(true)
        .custom_flags(OFlags::NONBLOCK.bits().cast_signed())
        .open(path)
        .ok()
}

impl Machine {
    pub fn job_dir(&self, id: &str) -> PathBuf {
        self.state_dir().join("jobs").join(id)
    }

    /// Every process that supervises a job of this Machine.
    pub fn supervisors(&self) -> Vec<Pid> {
        let jobs = self.state_dir().join("jobs");
        let jobs = jobs.to_str().unwrap();
        std::fs::read_dir("/proc")
            .unwrap()
            .filter_map(|entry| {
                let entry = entry.unwrap();
                let pid = entry.file_name().to_str()?.parse().ok()?;
                let command = std::fs::read(entry.path().join("cmdline")).ok()?;
                let command = String::from_utf8_lossy(&command);
                (command.contains("supervise-job") && command.contains(jobs))
                    .then(|| Pid::from_raw(pid))?
            })
            .collect()
    }

    /// Sends a signal to the daemon and waits until it is gone.
    pub async fn end_daemon(&self, signal: Signal) {
        let pid = Pid::from_raw(self.daemon_pid().unwrap()).unwrap();
        rustix::process::kill_process(pid, signal).unwrap();
        let lock = self.state_dir().join("daemon.lock");
        until("the daemon to end", async || try_shared_lock(&lock)).await;
    }

    /// Stops what the test left running, so no command outlives it.
    pub fn stop_jobs(&self) {
        use std::io::Write as _;

        let Ok(jobs) = std::fs::read_dir(self.state_dir().join("jobs")) else {
            return;
        };
        for supervisor in self.supervisors() {
            let _ = rustix::process::kill_process(supervisor, Signal::CONT);
        }
        for job in jobs.flatten() {
            if let Some(mut control) = open_control(&job.path().join("control")) {
                let _ = control.write_all(b"s");
            }
        }
        for _ in 0..200 {
            if self.supervisors().is_empty() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
