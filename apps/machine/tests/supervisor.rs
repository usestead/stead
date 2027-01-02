//! Jobs that outlive their daemon, and the races between a daemon, a supervisor,
//! a stop, and a delete. Everything runs through the built binary.

#![cfg(target_os = "linux")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "Fixture helpers fail the test on setup or RPC errors"
)]
mod common;

use std::{
    fs::File,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

use common::{
    Machine,
    jobs::{
        Client, OWNER, Processes, REPORT_IDS, cancel, create, find, open_control, request, start,
        stdout, try_shared_lock, until, wait_settled,
    },
};
use machine_protocol::v1::{
    CreateJobFailureReason, CreateJobRequest, DeleteJobRequest, Job, JobState, ListJobsRequest,
    LostCause, create_job_response,
};
use rustix::process::Signal;
use tokio::{process::Child, task::JoinHandle};

const ID: &str = "0123456789abcdef0123456789abcdef";
const OTHER_ID: &str = "1123456789abcdef0123456789abcdef";

async fn connect(machine: &Machine) -> (Child, Client) {
    let (child, channel) = machine.attach().await;
    (child, Client::new(channel))
}

/// A shell condition that holds the command until the test makes `go`.
fn until_go(then: &str) -> String {
    format!(
        "{REPORT_IDS}echo before; for i in $(seq 600); do [ -e go ] && break; sleep 0.05; done; {then}"
    )
}

fn release(machine: &Machine) {
    std::fs::write(machine.root().join("go"), "").unwrap();
}

fn assert_job(job: &Job, state: JobState, cause: LostCause) {
    assert_eq!(
        (job.state(), job.lost_cause()),
        (state, cause),
        "unexpected record {job:?}"
    );
}

fn edit_record(path: &Path, edit: impl FnOnce(&mut serde_json::Value)) {
    let mut record = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    edit(&mut record);
    std::fs::write(path, record.to_string()).unwrap();
}

/// A start that is stopped between the directory and the lock of the supervisor.
struct HeldStart {
    id: String,
    lock: File,
    create: JoinHandle<Result<create_job_response::Result, tonic::Status>>,
    marker: PathBuf,
}

impl HeldStart {
    /// Takes the lock before the supervisor does. When the supervisor is first,
    /// the job runs, and the next try uses another id.
    async fn new(machine: &Machine, client: &Client) -> Self {
        for attempt in 0..50 {
            let id = format!("{attempt:032x}");
            let marker = machine.root().join(&id);
            let mut client = client.clone();
            let mut request = request(&id, &format!("echo run >> {id}; sleep 0.2"));
            request.env.insert("HELD".into(), "yes".into());
            let create = tokio::spawn(async move {
                let response = client.create_job(request).await?;
                Ok(response.into_inner().result.unwrap())
            });
            let path = machine.job_dir(&id).join("supervisor.lock");
            let lock = tokio::task::spawn_blocking(move || {
                let deadline = Instant::now() + Duration::from_secs(5);
                while !path.exists() && Instant::now() < deadline {
                    std::hint::spin_loop();
                }
                try_shared_lock(&path)
            });
            if let Some(lock) = lock.await.unwrap() {
                return Self {
                    id,
                    lock,
                    create,
                    marker,
                };
            }
            create.await.unwrap().unwrap();
        }
        panic!("the supervisor was always first");
    }

    /// Waits until the supervisor has the pipe open, so only the lock holds it.
    async fn supervisor_is_waiting(&self, machine: &Machine) -> File {
        let control = machine.job_dir(&self.id).join("control");
        until("the supervisor to open its pipe", async || {
            open_control(&control)
        })
        .await
    }

    /// Lets the supervisor go on, waits for its end, and says how often the
    /// command ran.
    async fn finish(self, machine: &Machine) -> usize {
        drop(self.lock);
        until("the supervisor to end", async || {
            machine.supervisors().is_empty().then_some(())
        })
        .await;
        std::fs::read_to_string(&self.marker).map_or(0, |text| text.lines().count())
    }
}

#[tokio::test]
async fn output_goes_on_after_the_daemon_is_killed() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    let command = "for i in $(seq 100); do echo line $i; sleep 0.1; done";
    create(&mut client, ID, command).await;
    machine.end_daemon(Signal::KILL).await;

    let output = machine.job_dir(ID).join("stdout");
    let lines = || std::fs::read_to_string(&output).unwrap().lines().count();
    let at_the_kill = lines();
    until("three more lines without a daemon", async || {
        (lines() >= at_the_kill + 3).then_some(())
    })
    .await;
}

#[tokio::test]
async fn the_lifetime_ends_without_a_daemon() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    let mut timed = request(ID, &format!("{REPORT_IDS}sleep 30 & wait"));
    timed.timeout.get_or_insert_with(Default::default).seconds = 2;
    start(&mut client, timed).await;
    let processes = Processes::of(&machine, ID).await;
    machine.end_daemon(Signal::KILL).await;
    assert!(!processes.group_is_empty(), "the lifetime ended too early");

    let status = machine.job_dir(ID).join("status.json");
    until("the result without a daemon", async || {
        status.exists().then_some(())
    })
    .await;
    assert!(processes.group_is_empty());
    let (_attach, mut client) = connect(&machine).await;
    let job = find(&mut client, ID).await.unwrap();
    assert_job(&job, JobState::TimedOut, LostCause::Unspecified);
}

#[tokio::test]
async fn a_machine_without_bash_refuses_the_start() {
    let machine = Machine::new();
    let empty = machine.home.path().join("empty");
    std::fs::create_dir(&empty).unwrap();
    let (_attach, channel) = machine.attach_with_path(Some(&empty)).await;
    let mut client = Client::new(channel);

    let create_job_response::Result::Failure(failure) =
        start(&mut client, request(ID, "true")).await
    else {
        panic!("the start was not refused");
    };
    assert_eq!(failure.reason(), CreateJobFailureReason::Unavailable);
    assert!(failure.message.contains("bash"), "{}", failure.message);
    assert!(!machine.job_dir(ID).exists());
    assert!(find(&mut client, ID).await.is_none());

    // A second start that waited for the first gets the same refusal.
    let held = HeldStart::new(&machine, &client).await;
    let mut other = client.clone();
    let again = request(&held.id, "true");
    let second = tokio::spawn(async move { start(&mut other, again).await });
    held.supervisor_is_waiting(&machine).await;
    drop(held.lock);
    let first = held.create.await.unwrap().unwrap();
    assert!(matches!(first, create_job_response::Result::Failure(_)));
    assert_eq!(second.await.unwrap(), first);
}

#[tokio::test]
async fn a_replaced_or_deleted_binary_still_starts_jobs() {
    let machine = Machine::new();
    let binary = machine.home.path().join("stead-machine");
    std::fs::copy(env!("CARGO_BIN_EXE_stead-machine"), &binary).unwrap();
    let (_attach, channel) = machine.attach_with_binary(binary.to_str().unwrap()).await;
    let mut client = Client::new(channel);

    // An answer proves that `attach` started the daemon from the binary.
    assert!(find(&mut client, ID).await.is_none());
    let other = machine.home.path().join("other");
    std::fs::write(&other, "not a binary").unwrap();
    std::fs::rename(&other, &binary).unwrap();
    create(&mut client, ID, "true").await;
    let job = wait_settled(&mut client, ID).await;
    assert_job(&job, JobState::Succeeded, LostCause::Unspecified);

    std::fs::remove_file(&binary).unwrap();
    create(&mut client, OTHER_ID, "true").await;
    let job = wait_settled(&mut client, OTHER_ID).await;
    assert_job(&job, JobState::Succeeded, LostCause::Unspecified);
}

#[tokio::test]
async fn the_command_and_its_environment_stay_out_of_reach() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    let mut job = request(ID, &format!("{REPORT_IDS}echo $SECRET $PATH; sleep 30"));
    job.env.insert("SECRET".into(), "s3cr3t".into());
    start(&mut client, job).await;
    let processes = Processes::of(&machine, ID).await;

    let (group, supervisor) = (processes.group, processes.supervisor);
    assert_eq!(rustix::process::getsid(Some(supervisor)), Ok(supervisor));
    assert_eq!(rustix::process::getsid(Some(group)), Ok(supervisor));
    assert_eq!(rustix::process::getpgid(Some(group)), Ok(group));

    let supervisor = PathBuf::from(format!(
        "/proc/{}",
        processes.supervisor.as_raw_nonzero().get()
    ));
    let arguments = std::fs::read(supervisor.join("cmdline")).unwrap();
    let arguments = String::from_utf8_lossy(&arguments).into_owned();
    assert!(arguments.contains("supervise-job"));
    assert!(!arguments.contains("sleep") && !arguments.contains("s3cr3t"));
    for file in std::fs::read_dir(machine.job_dir(ID)).unwrap() {
        let path = file.unwrap().path();
        if !path.ends_with("control") && !path.ends_with("stdout") {
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(!text.contains("s3cr3t"), "{} holds it", path.display());
        }
    }
    // The command has the variable, and the lock and the pipe are not open in it.
    until("the command to print", async || {
        stdout(&mut client, ID)
            .await
            .contains("s3cr3t /")
            .then_some(())
    })
    .await;
    let command = format!("/proc/{}/fd", processes.group.as_raw_nonzero().get());
    for descriptor in std::fs::read_dir(command).unwrap() {
        // `bash` can close one between the listing and this read.
        let Ok(target) = std::fs::read_link(descriptor.unwrap().path()) else {
            continue;
        };
        assert!(!target.starts_with(machine.job_dir(ID)), "{target:?}");
    }
}

#[tokio::test]
async fn a_stop_during_the_start_prevents_the_command() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    let held = HeldStart::new(&machine, &client).await;
    let control = held.supervisor_is_waiting(&machine).await;
    let (id, mut other) = (held.id.clone(), client.clone());
    let stop = tokio::spawn(async move { cancel(&mut other, &id).await });
    until("the stop to be in the pipe", async || {
        (rustix::io::ioctl_fionread(&control).unwrap() > 0).then_some(())
    })
    .await;

    let id = held.id.clone();
    assert_eq!(held.finish(&machine).await, 0, "the command ran");
    let stopped = stop.await.unwrap();
    assert_job(&stopped, JobState::Cancelled, LostCause::Unspecified);
    assert_eq!(stopped.signal, None);
    assert_eq!(find(&mut client, &id).await.unwrap(), stopped);
}

#[tokio::test]
async fn a_stop_that_is_not_proved_during_the_start_prevents_the_command() {
    let machine = Machine::new();
    let (_attach, client) = connect(&machine).await;
    let held = HeldStart::new(&machine, &client).await;
    let mut other = client.clone();
    let stopped = cancel(&mut other, &held.id).await;
    assert_job(&stopped, JobState::Lost, LostCause::CancelUnproved);
    assert_eq!(held.finish(&machine).await, 0, "the command ran");
}

#[tokio::test]
async fn a_result_after_an_unproved_stop_changes_nothing() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, &until_go("echo after; exit 3")).await;
    let processes = Processes::of(&machine, ID).await;
    processes.signal_supervisor(Signal::STOP);
    let lost = cancel(&mut client, ID).await;
    assert_job(&lost, JobState::Lost, LostCause::CancelUnproved);

    release(&machine);
    let output = machine.job_dir(ID).join("status.json");
    let before = std::fs::read(&output).unwrap();
    until("the command to end", async || {
        let status = format!("/proc/{}/stat", processes.group.as_raw_nonzero().get());
        std::fs::read_to_string(status)
            .is_ok_and(|status| status.contains(") Z "))
            .then_some(())
    })
    .await;
    processes.signal_supervisor(Signal::CONT);
    until("the supervisor to end", async || {
        machine.supervisors().is_empty().then_some(())
    })
    .await;
    assert_eq!(std::fs::read(&output).unwrap(), before);
    assert_eq!(find(&mut client, ID).await.unwrap(), lost);

    machine.end_daemon(Signal::TERM).await;
    let (_attach, mut client) = connect(&machine).await;
    assert_eq!(find(&mut client, ID).await.unwrap(), lost);
}

#[tokio::test]
async fn a_job_outlives_its_daemon() {
    for signal in [Signal::TERM, Signal::KILL] {
        let machine = Machine::new();
        let (_attach, mut client) = connect(&machine).await;
        create(&mut client, ID, &until_go("echo after; exit 3")).await;
        let processes = Processes::of(&machine, ID).await;
        let ending = Instant::now();
        machine.end_daemon(signal).await;
        assert!(
            ending.elapsed() < Duration::from_secs(1),
            "the job held up its daemon for {:?}",
            ending.elapsed()
        );

        let (_attach, mut client) = connect(&machine).await;
        let running = find(&mut client, ID).await.unwrap();
        assert_job(&running, JobState::Running, LostCause::Unspecified);
        // A known id is the same job, also after the takeover.
        assert_eq!(create(&mut client, ID, "false").await.id, ID);
        release(&machine);
        let job = wait_settled(&mut client, ID).await;
        assert_job(&job, JobState::Failed, LostCause::Unspecified);
        assert_eq!(job.exit_code, Some(3));
        let output = stdout(&mut client, ID).await;
        assert!(output.ends_with("before\nafter\n"), "{output}");
        assert_eq!(job.stdout.unwrap().bytes, output.len() as u64);
        assert!(processes.group_is_empty());
    }
}

#[tokio::test]
async fn a_job_that_ended_without_a_daemon_keeps_its_result() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, &until_go("exit 0")).await;
    machine.end_daemon(Signal::KILL).await;
    release(&machine);
    let status = machine.job_dir(ID).join("status.json");
    until("the result without a daemon", async || {
        status.exists().then_some(())
    })
    .await;
    let ended = SystemTime::now();
    // A restart of the Machine before the report changes nothing about it.
    edit_record(&machine.job_dir(ID).join("job.json"), |job| {
        job["boot_id"] = "an earlier boot".into();
    });

    let (_attach, mut client) = connect(&machine).await;
    let job = find(&mut client, ID).await.unwrap();
    assert_job(&job, JobState::Succeeded, LostCause::Unspecified);
    assert_eq!(job.exit_code, Some(0));
    let ended_at = SystemTime::try_from(job.ended_at.unwrap()).unwrap();
    assert!(ended_at <= ended, "the end is the time of the takeover");
}

#[tokio::test]
async fn a_stop_reaches_a_job_after_a_takeover() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, &format!("{REPORT_IDS}sleep 30 & wait")).await;
    let processes = Processes::of(&machine, ID).await;
    machine.end_daemon(Signal::KILL).await;

    let (_attach, mut client) = connect(&machine).await;
    let mut other = client.clone();
    let (first, second) = tokio::join!(cancel(&mut client, ID), cancel(&mut other, ID));
    assert_job(&first, JobState::Cancelled, LostCause::Unspecified);
    assert_eq!(first.signal.as_deref(), Some("SIGKILL"));
    assert_eq!(second, first);
    assert!(processes.group_is_empty());
    assert_eq!(cancel(&mut client, ID).await, first);
}

#[tokio::test]
async fn a_stop_at_the_end_of_the_command_leaves_one_true_result() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    for attempt in 0..20 {
        let id = format!("{attempt:032x}");
        create(&mut client, &id, "sleep 0.03").await;
        tokio::time::sleep(Duration::from_millis(20 + attempt)).await;
        let job = cancel(&mut client, &id).await;
        let wanted = match job.exit_code {
            Some(0) => JobState::Succeeded,
            _ => JobState::Cancelled,
        };
        assert_job(&job, wanted, LostCause::Unspecified);
        assert_eq!(find(&mut client, &id).await.unwrap(), job);
    }
}

#[tokio::test]
async fn a_job_without_its_supervisor_is_ended_and_lost_without_a_cause() {
    for daemon_runs in [true, false] {
        let machine = Machine::new();
        let (attach, mut client) = connect(&machine).await;
        create(&mut client, ID, &format!("{REPORT_IDS}sleep 30")).await;
        let processes = Processes::of(&machine, ID).await;
        let mut session = (attach, client);
        if !daemon_runs {
            machine.end_daemon(Signal::KILL).await;
        }
        processes.signal_supervisor(Signal::KILL);
        if !daemon_runs {
            session = connect(&machine).await;
        }
        let client = &mut session.1;

        let stopped = cancel(client, ID).await;
        assert_job(&stopped, JobState::Lost, LostCause::Unspecified);
        assert_eq!(wait_settled(client, ID).await, stopped);
        let output = stdout(client, ID).await;
        assert_eq!(stopped.stdout.unwrap().bytes, output.len() as u64);
        assert!(!output.is_empty());
        assert!(processes.group_is_empty(), "the command goes on unwatched");
    }
}

#[tokio::test]
async fn a_command_after_an_unproved_stop_ends_with_its_supervisor() {
    for same_daemon in [true, false] {
        let machine = Machine::new();
        let mut session = connect(&machine).await;
        create(&mut session.1, ID, &format!("{REPORT_IDS}sleep 30")).await;
        let processes = Processes::of(&machine, ID).await;
        processes.signal_supervisor(Signal::STOP);
        let lost = cancel(&mut session.1, ID).await;
        assert_job(&lost, JobState::Lost, LostCause::CancelUnproved);
        if !same_daemon {
            machine.end_daemon(Signal::KILL).await;
            session = connect(&machine).await;
        }
        assert!(!processes.group_is_empty(), "the command ended too early");

        processes.signal_supervisor(Signal::KILL);
        until("the command to end", async || {
            processes.group_is_empty().then_some(())
        })
        .await;
        assert_eq!(find(&mut session.1, ID).await.unwrap(), lost);
    }
}

#[tokio::test]
async fn a_refused_start_without_a_daemon_leaves_no_doubt_about_a_command() {
    let machine = Machine::new();
    let empty = machine.home.path().join("empty");
    std::fs::create_dir(&empty).unwrap();
    let (_attach, channel) = machine.attach_with_path(Some(&empty)).await;
    let held = HeldStart::new(&machine, &Client::new(channel)).await;
    held.supervisor_is_waiting(&machine).await;
    machine.end_daemon(Signal::KILL).await;
    let id = held.id.clone();
    assert_eq!(held.finish(&machine).await, 0, "the command ran");

    let (_attach, mut client) = connect(&machine).await;
    let job = find(&mut client, &id).await.unwrap();
    assert_job(&job, JobState::Lost, LostCause::Unspecified);
}

#[tokio::test]
async fn a_command_that_no_one_can_name_is_not_called_stopped() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, &format!("{REPORT_IDS}sleep 30")).await;
    let processes = Processes::of(&machine, ID).await;
    let record = machine.job_dir(ID).join("process.json");
    // The leader looks like another process that has the same id by now.
    edit_record(&record, |process| process["started"] = 1.into());
    processes.signal_supervisor(Signal::KILL);

    let job = wait_settled(&mut client, ID).await;
    assert_job(&job, JobState::Lost, LostCause::CancelUnproved);
    assert!(!processes.group_is_empty(), "a stranger was killed");
    processes.kill_group();
}

#[tokio::test]
async fn a_job_from_before_a_reboot_is_lost_to_the_reboot() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, &format!("{REPORT_IDS}sleep 30")).await;
    let processes = Processes::of(&machine, ID).await;
    machine.end_daemon(Signal::KILL).await;
    processes.signal_supervisor(Signal::KILL);
    processes.kill_group();
    edit_record(&machine.job_dir(ID).join("job.json"), |job| {
        job["boot_id"] = "an earlier boot".into();
    });

    let (_attach, mut client) = connect(&machine).await;
    let job = find(&mut client, ID).await.unwrap();
    assert_job(&job, JobState::Lost, LostCause::MachineRebooted);
}

/// Writes a job as a daemon without supervisors stored it.
fn store_old_job(machine: &Machine, id: &str, status: Option<serde_json::Value>) {
    let directory = machine.job_dir(id);
    std::fs::create_dir_all(&directory).unwrap();
    let boot_id = std::fs::read_to_string("/proc/sys/kernel/random/boot_id").unwrap();
    let start = serde_json::json!({
        "job_id": id, "owner": OWNER, "command": "sleep 30", "cwd": "/", "pid": 4_000_000,
        "started_at_ms": 1_700_000_000_000_u64, "boot_id": boot_id.trim(), "lifetime_ms": 60_000,
    });
    std::fs::write(directory.join("job.json"), start.to_string()).unwrap();
    std::fs::write(directory.join("stdout"), "partial").unwrap();
    std::fs::write(directory.join("stderr"), "").unwrap();
    let truncation = r#"{"stdout":true,"stderr":false}"#;
    std::fs::write(directory.join("truncated.json"), truncation).unwrap();
    if let Some(status) = status {
        std::fs::write(directory.join("status.json"), status.to_string()).unwrap();
    }
}

#[tokio::test]
async fn the_files_of_a_daemon_without_supervisors_are_read() {
    let machine = Machine::new();
    store_old_job(&machine, ID, None);
    let status = serde_json::json!({
        "state": JobState::Failed as i32, "ended_at_ms": 1_700_000_005_000_u64, "exit_code": 7,
        "signal": null, "stdout_bytes": 7, "stderr_bytes": 0, "wall_time_ms": 5000,
        "stdout_truncated": true, "stderr_truncated": false, "lost_cause": null,
    });
    store_old_job(&machine, OTHER_ID, Some(status));
    // A delete or a start that did not finish left no `job.json`.
    let incomplete = machine.job_dir("2123456789abcdef0123456789abcdef");
    std::fs::create_dir(&incomplete).unwrap();
    std::fs::write(incomplete.join("stdout"), "left over").unwrap();

    let (_attach, mut client) = connect(&machine).await;
    let lost = find(&mut client, ID).await.unwrap();
    assert_job(&lost, JobState::Lost, LostCause::DaemonRestarted);
    assert_eq!(lost.timeout.unwrap().seconds, 60);
    let output = lost.stdout.unwrap();
    assert_eq!((output.bytes, output.truncated), (7, true));
    assert!(!lost.stderr.unwrap().truncated);
    assert_eq!(stdout(&mut client, ID).await, "partial");

    let failed = find(&mut client, OTHER_ID).await.unwrap();
    assert_job(&failed, JobState::Failed, LostCause::Unspecified);
    assert_eq!(failed.exit_code, Some(7));
    assert!(!incomplete.exists());
}

#[tokio::test]
async fn a_daemon_that_is_killed_during_a_start_leaves_one_outcome() {
    let machine = Machine::new();
    let (_attach, client) = connect(&machine).await;
    let mut request: CreateJobRequest = request(ID, "echo run >> marker; sleep 0.2");
    request.cwd = Some(machine.root().to_str().unwrap().into());
    let mut other = client.clone();
    let create = tokio::spawn(async move { other.create_job(request).await });
    let record = machine.job_dir(ID).join("job.json");
    until("the job directory", async || record.exists().then_some(())).await;
    machine.end_daemon(Signal::KILL).await;
    drop(create.await);

    let (_attach, mut client) = connect(&machine).await;
    let job = wait_settled(&mut client, ID).await;
    until("the supervisor to end", async || {
        machine.supervisors().is_empty().then_some(())
    })
    .await;
    let ran = machine.root().join("marker").exists();
    let wanted = if ran {
        JobState::Succeeded
    } else {
        JobState::Lost
    };
    assert_job(&job, wanted, LostCause::Unspecified);
}

#[tokio::test]
async fn a_job_that_the_next_daemon_calls_lost_never_starts() {
    for deleted in [false, true] {
        let machine = Machine::new();
        let (_attach, client) = connect(&machine).await;
        let held = HeldStart::new(&machine, &client).await;
        held.supervisor_is_waiting(&machine).await;
        machine.end_daemon(Signal::KILL).await;

        let (_attach, mut client) = connect(&machine).await;
        let job = find(&mut client, &held.id).await.unwrap();
        assert_job(&job, JobState::Lost, LostCause::Unspecified);
        if deleted {
            let request = DeleteJobRequest {
                request_id: String::new(),
                job_id: held.id.clone(),
                owner: OWNER.into(),
            };
            client.delete_job(request).await.unwrap();
            assert!(!machine.job_dir(&held.id).exists());
        }
        assert_eq!(machine.supervisors().len(), 1, "the supervisor is not late");
        assert_eq!(held.finish(&machine).await, 0, "the command ran");
    }
}

#[tokio::test]
async fn jobs_from_before_a_restart_count_toward_the_limit() {
    let machine = Machine::new();
    machine.cli(&["limits", "set", "--max-running-jobs", "1"]);
    let (_attach, mut client) = connect(&machine).await;
    create(&mut client, ID, "sleep 30").await;
    machine.end_daemon(Signal::KILL).await;

    let (_attach, mut client) = connect(&machine).await;
    let refused = client.create_job(request(OTHER_ID, "true")).await;
    assert_eq!(refused.unwrap_err().code(), tonic::Code::ResourceExhausted);
    let list = client.list_jobs(ListJobsRequest {}).await.unwrap();
    assert_eq!(list.into_inner().running, 1);
    cancel(&mut client, ID).await;
    create(&mut client, OTHER_ID, "true").await;
}

#[tokio::test]
async fn a_second_start_waits_for_the_first_answer() {
    let machine = Machine::new();
    let (_attach, client) = connect(&machine).await;
    let held = HeldStart::new(&machine, &client).await;
    let mut other = client.clone();
    let id = held.id.clone();
    let mut second = tokio::spawn(async move { create(&mut other, &id, "false").await });
    let early = tokio::time::timeout(Duration::from_millis(300), &mut second).await;
    assert!(early.is_err(), "the second start did not wait");

    // The table stays open to other calls while a start waits.
    let mut other = client.clone();
    create(&mut other, ID, "true").await;

    let HeldStart {
        id,
        lock,
        create,
        marker,
    } = held;
    drop(lock);
    let create_job_response::Result::Job(first) = create.await.unwrap().unwrap() else {
        panic!("the first start was refused");
    };
    assert_eq!(second.await.unwrap().created_at, first.created_at);
    let job = wait_settled(&mut other, &id).await;
    assert_job(&job, JobState::Succeeded, LostCause::Unspecified);
    assert_eq!(std::fs::read_to_string(marker).unwrap(), "run\n");
}

#[tokio::test]
async fn a_client_that_leaves_during_a_start_does_not_lose_the_result() {
    let machine = Machine::new();
    let (attach, client) = connect(&machine).await;
    let held = HeldStart::new(&machine, &client).await;
    held.create.abort();
    drop((attach, client));
    let (_attach, mut client) = connect(&machine).await;
    drop(held.lock);
    let job = wait_settled(&mut client, &held.id).await;
    assert_job(&job, JobState::Succeeded, LostCause::Unspecified);
}

#[tokio::test]
async fn a_start_without_an_answer_leaves_the_decision_to_the_lock() {
    let machine = Machine::new();
    let (_attach, mut client) = connect(&machine).await;
    let mut held = HeldStart::new(&machine, &client).await;
    let waiting = Instant::now();
    let answer = (&mut held.create).await.unwrap().unwrap();
    assert!(matches!(answer, create_job_response::Result::Job(_)));
    let seconds = waiting.elapsed().as_secs();
    assert!((9..20).contains(&seconds), "it waited {seconds} seconds");
    let job = wait_settled(&mut client, &held.id).await;
    assert_job(&job, JobState::Lost, LostCause::Unspecified);
    assert_eq!(held.finish(&machine).await, 0, "the command ran");
}
