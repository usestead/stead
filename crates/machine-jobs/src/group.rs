//! The process group of one command: how a stop reaches it, and the proof that
//! nothing of it is left.

use std::time::Duration;

use rustix::process::Pid;
use tokio::time::{Instant, sleep};

const POLL: Duration = Duration::from_millis(10);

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
