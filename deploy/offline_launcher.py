"""Independent offline process supervisor; never imported by hosted SSR.

Launches only the read-only backend, static artifact server, and dedicated kiosk.
No installation, downloads, vehicle communication, or operating-system shutdown.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def launch_url(recording: str | None = None, rate: float = 1.0) -> str:
    endpoint = "ws://127.0.0.1:8765/ws/telemetry"
    if recording:
        endpoint += "?" + urlencode({"recording": recording, "rate": rate, "loop": "true"})
    return "http://127.0.0.1:4173/?" + urlencode({"source": "websocket", "ws": endpoint})


def validate_recording(root: Path, filename: str | None) -> None:
    if filename is None:
        return
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise ValueError("Recording must be a filename inside recordings/, not a path")
    folder = (root / "recordings").resolve()
    path = (folder / filename).resolve()
    if path.parent != folder or path.suffix.lower() not in {".csv", ".json", ".log", ".asc", ".trc"} or not path.is_file():
        raise ValueError(f"Recording unavailable or not permitted: {filename}")


def find_frontend(root: Path, explicit: Path | None = None) -> Path:
    candidates = [explicit] if explicit is not None else [
        root / "frontend", root / "dist/client", root / ".output/public", root / ".output/client",
    ]
    for candidate in candidates:
        if candidate is not None and (candidate / "index.html").is_file() and (candidate / "assets").is_dir():
            return candidate.resolve()
    raise ValueError("Complete prerendered frontend missing (index.html + assets/). Prepare the production artifact first; see README.")


def ensure_ports_free() -> None:
    for port in (4173, 8765):
        with socket.socket() as probe:
            # A just-closed HTTP connection can leave TIME_WAIT sockets. Check
            # for a real listener rather than falsely rejecting a clean restart.
            probe.settimeout(0.3)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                raise ValueError(f"Local port {port} is occupied; stop the previous bench session first")


class ManagedProcess:
    """Own one process group; restart a crashed service after two seconds."""

    def __init__(self, name: str, command: list[str], root: Path, env: dict[str, str], logs: Path):
        self.name, self.command, self.root, self.env = name, command, root, env
        self.logs = logs
        self.process: subprocess.Popen | None = None
        self.log = None
        self.restart_at = 0.0

    def start(self) -> None:
        if self.log is None:
            self.log = (self.logs / f"{self.name}.log").open("ab", buffering=0)
        options = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
        self.process = subprocess.Popen(self.command, cwd=self.root, env=self.env,
                                        stdin=subprocess.DEVNULL, stdout=self.log, stderr=self.log, **options)
        print(f"Started {self.name} (PID {self.process.pid})", flush=True)

    def maintain(self, now: float) -> None:
        if self.process is not None and self.process.poll() is not None:
            print(f"{self.name} exited ({self.process.returncode}); restarting in 2 seconds", flush=True)
            self.process = None
            self.restart_at = now + 2.0
        if self.process is None and now >= self.restart_at:
            self.start()

    def stop(self, *, browser: bool = False) -> None:
        process = self.process
        try:
            if process is not None and process.poll() is None:
                if os.name == "nt":
                    if browser:
                        # WM_CLOSE requests an orderly close of this kiosk's windows only.
                        import ctypes
                        from ctypes import wintypes
                        user32 = ctypes.windll.user32
                        callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
                        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
                        user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
                        user32.EnumWindows.argtypes = [callback_type, wintypes.LPARAM]

                        @callback_type
                        def close_window(hwnd, _):
                            pid = wintypes.DWORD()
                            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                            if pid.value == process.pid:
                                user32.PostMessageW(hwnd, 0x0010, 0, 0)
                            return True

                        user32.EnumWindows(close_window, 0)
                    else:
                        process.send_signal(signal.CTRL_BREAK_EVENT)
                else:
                    os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    if os.name == "nt":
                        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
                    else:
                        os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)
        except ProcessLookupError:
            pass  # The owned process exited between poll() and signalling.
        finally:
            if self.log is not None:
                self.log.close()
                self.log = None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frontend-dir", type=Path)
    parser.add_argument("--browser", type=Path)
    parser.add_argument("--recording")
    parser.add_argument("--rate", type=float, choices=(0.5, 1.0, 2.0), default=1.0)
    parser.add_argument("--no-browser", action="store_true", help="Services only for local tests")
    args = parser.parse_args()
    frontend = find_frontend(ROOT, args.frontend_dir)
    validate_recording(ROOT, args.recording)
    if not args.no_browser and (args.browser is None or not args.browser.is_file()):
        parser.error("Supply the installed Chromium/Chrome/Edge executable with --browser")
    ensure_ports_free()
    runtime = ROOT / "logs/offline"
    runtime.mkdir(parents=True, exist_ok=True)
    stop_file = runtime / "stop.request"
    stop_file.unlink(missing_ok=True)
    env = dict(os.environ)
    env.update(TELEMETRY_HOST="127.0.0.1", TELEMETRY_PORT="8765",
               TELEMETRY_ALLOWED_ORIGINS="http://127.0.0.1:4173", TELEMETRY_MAX_CONNECTIONS="4")
    env.pop("TELEMETRY_RECORDING", None)
    if args.recording:
        env["TELEMETRY_RECORDING"] = args.recording
    services = [
        ManagedProcess("backend", [sys.executable, str(ROOT / "backend/run.py")], ROOT, env, runtime),
        ManagedProcess("frontend", [sys.executable, str(ROOT / "deploy/serve_frontend.py"),
                                   "--directory", str(frontend)], ROOT, env, runtime),
    ]
    browser = None
    stopping = False

    def request_stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, request_stop)
    signal.signal(signal.SIGTERM, request_stop)
    if os.name == "nt":
        signal.signal(signal.SIGBREAK, request_stop)
    print("Offline bench session. Close the kiosk, press Ctrl+C here, or use start-windows.ps1 -Stop to exit.", flush=True)
    print(f"Mode: {'recorded: ' + args.recording if args.recording else 'simulated'}; logs: {runtime}", flush=True)
    try:
        for service in services:
            service.start()
        while not stopping and not stop_file.exists():
            for service in services:
                service.maintain(time.monotonic())
            if not args.no_browser and browser is None:
                try:
                    with urlopen("http://127.0.0.1:4173/", timeout=0.3) as response:
                        frontend_ready = response.status == 200
                except OSError:
                    frontend_ready = False
                if frontend_ready:
                    browser = ManagedProcess("kiosk", [str(args.browser), "--kiosk", "--app=" + launch_url(args.recording, args.rate),
                        "--user-data-dir=" + str(runtime / "kiosk-profile"), "--no-first-run", "--no-default-browser-check",
                        "--disable-background-mode", "--disable-session-crashed-bubble", "--window-size=1920,720",
                        "--disable-background-networking", "--disable-component-update", "--disable-sync"], ROOT, env, runtime)
                    browser.start()
            if browser is not None and browser.process is not None and browser.process.poll() is not None:
                break  # Deliberate kiosk close ends the Windows session.
            time.sleep(0.1)
    finally:
        try:
            if browser is not None:
                browser.stop(browser=True)
        finally:
            for service in reversed(services):
                try:
                    service.stop()
                except OSError as exc:
                    print(f"Could not stop {service.name}: {exc}", file=sys.stderr)
            stop_file.unlink(missing_ok=True)
            print("Bench session stopped; owned processes released. The computer remains on.", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError) as exc:
        print(f"Cannot start offline bench: {exc}", file=sys.stderr)
        sys.exit(1)