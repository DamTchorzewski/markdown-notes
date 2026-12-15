//! Is the user still at the computer? The auto-lock asks every few seconds: a computer that slept, or a screen that
//! is locked, forgets the keys of every vault (ADR 0008). No OS events, only checks that work from a plain thread.

use std::time::{Duration, SystemTime};

/// How far the wall clock may run ahead of the timer between two checks before it counts as a sleep. The thread is
/// paused while the computer sleeps, but the wall clock keeps going.
const SLEEP_SLACK: Duration = Duration::from_secs(60);

/// True when more wall-clock time passed between two checks than the `tick` the thread slept for, by a margin.
pub fn slept(last: SystemTime, now: SystemTime, tick: Duration) -> bool {
    now.duration_since(last).is_ok_and(|gone| gone > tick + SLEEP_SLACK)
}

/// True while the session's screen is locked. On Windows the check needs a Win32 call (`OpenInputDesktop`), which
/// the workspace's `forbid(unsafe_code)` rules out; the sleep check still locks there.
#[cfg(windows)]
pub fn screen_locked() -> bool {
    false
}

/// True while the session's screen is locked; false when it cannot be told.
#[cfg(target_os = "macos")]
pub fn screen_locked() -> bool {
    // The console user's session dictionary says so; `ioreg` prints it without any framework binding.
    std::process::Command::new("ioreg")
        .args(["-n", "Root", "-d1"])
        .output()
        .is_ok_and(|out| String::from_utf8_lossy(&out.stdout).contains("\"CGSSessionScreenIsLocked\"=Yes"))
}

/// True while the session's screen is locked; false when it cannot be told.
#[cfg(all(unix, not(target_os = "macos")))]
pub fn screen_locked() -> bool {
    // systemd-logind's LockedHint, set by GNOME, KDE and other screen lockers.
    let session = std::env::var("XDG_SESSION_ID").unwrap_or_else(|_| "auto".into());
    std::process::Command::new("loginctl")
        .args(["show-session", &session, "--property=LockedHint", "--value"])
        .output()
        .is_ok_and(|out| String::from_utf8_lossy(&out.stdout).trim() == "yes")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wall_clock_jump_is_a_sleep() {
        let tick = Duration::from_secs(15);
        let last = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        assert!(!slept(last, last + Duration::from_secs(16), tick));
        assert!(!slept(last, last + Duration::from_secs(70), tick));
        assert!(slept(last, last + Duration::from_secs(600), tick));
        assert!(
            !slept(last, last - Duration::from_secs(600), tick),
            "a clock set back is not a sleep"
        );
    }
}
