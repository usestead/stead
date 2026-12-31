//! The process group of one command: how a stop reaches it, and the proof that
//! nothing of it is left.

use std::time::Duration;

use rustix::process::Pid;
use serde::{Deserialize, Serialize};
use tokio::time::{Instant, sleep};

use crate::STOP_BUDGET;

const POLL: Duration = Duration::from_millis(10);

/// The process that leads the group of a command. Its start time tells it from a
/// later process with the same id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Leader {
    pid: u32,
    started: u64,
}

impl Leader {
    pub fn of(pid: u32) -> Option<Self> {
        start_time(pid).map(|started| Self { pid, started })
    }

    /// Ends a command that lost its supervisor, and says whether its group is
    /// proved empty. An empty group needs no more. Another one is killed only
    /// when its leader is still this process, because the id can belong to
    /// someone else by now. It blocks its thread for at most the stop budget.
    pub fn end_orphan(self) -> bool {
        let Some(group) = ProcessGroup::led_by(self.pid) else {
            return false;
        };
        if group.is_empty() {
            return true;
        }
        if start_time(self.pid) != Some(self.started) {
            return false;
        }
        group.kill();
        let deadline = std::time::Instant::now() + STOP_BUDGET;
        while !group.is_empty() {
            if std::time::Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(POLL);
        }
        true
    }
}

/// When the process started, in clock ticks after the boot.
fn start_time(pid: u32) -> Option<u64> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    parse_start_time(&stat)
}

/// Field 22 of `proc(5)` `stat`. The name in field 2 can hold spaces and
/// parentheses, so the count starts after the last one.
fn parse_start_time(stat: &str) -> Option<u64> {
    let (_, fields) = stat.rsplit_once(')')?;
    fields.split_ascii_whitespace().nth(19)?.parse().ok()
}

#[derive(Clone, Copy)]
pub struct ProcessGroup(Pid);

impl ProcessGroup {
    /// The group that the process with this id leads.
    pub fn led_by(pid: u32) -> Option<Self> {
        Pid::from_raw(pid.cast_signed()).map(Self)
    }

    #[cfg(target_os = "linux")]
    pub fn kill(self) {
        let _ = rustix::process::kill_process_group(self.0, rustix::process::Signal::KILL);
    }
    #[cfg(not(target_os = "linux"))]
    pub fn kill(self) {}

    #[cfg(target_os = "linux")]
    fn is_empty(self) -> bool {
        rustix::process::test_kill_process_group(self.0)
            .is_err_and(|error| error == rustix::io::Errno::SRCH)
    }
    #[cfg(not(target_os = "linux"))]
    fn is_empty(self) -> bool {
        false
    }

    /// Kills what is left of the group, and says whether it was empty in time.
    pub async fn clear(self, deadline: Instant) -> bool {
        if self.is_empty() {
            return true;
        }
        self.kill();
        while !self.is_empty() {
            if Instant::now() >= deadline {
                return false;
            }
            sleep(POLL).await;
        }
        true
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::os::unix::process::CommandExt;

    use super::*;

    #[test]
    fn the_start_time_comes_after_a_name_with_parentheses() {
        let fields = (4..=21).map(|field| field.to_string()).collect::<Vec<_>>();
        let stat = format!("7 (a) b) c) S {} 4242 23", fields.join(" "));
        assert_eq!(parse_start_time(&stat), Some(4242));
        assert_eq!(parse_start_time("7 (sh) S 1"), None);
        assert_eq!(parse_start_time("7 sh"), None);
    }

    #[test]
    fn an_orphan_is_ended_only_when_its_leader_is_the_same_process() {
        let mut child = std::process::Command::new("sleep")
            .arg("60")
            .process_group(0)
            .spawn()
            .unwrap();
        let leader = Leader::of(child.id()).unwrap();
        let stranger = Leader {
            started: leader.started + 1,
            ..leader
        };
        assert!(!stranger.end_orphan());
        assert!(child.try_wait().unwrap().is_none());

        // Its parent, this test, reaps it in the meantime.
        let waiter = std::thread::spawn(move || child.wait().unwrap());
        assert!(leader.end_orphan());
        assert!(!waiter.join().unwrap().success());
        // A group that is empty is proved also without the process.
        assert!(stranger.end_orphan());
    }
}
