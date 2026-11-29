"""Offline launcher rules and real owned-process lifecycle tests (no browser/OS dependencies)."""
import importlib.util
import asyncio
import json
import os
from pathlib import Path
import signal
import re
import socket
import subprocess
import sys
import time
from urllib.parse import parse_qs, urlparse
from urllib.request import urlopen

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus

DEPLOY = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("offline_launcher", DEPLOY / "offline_launcher.py")
assert spec is not None and spec.loader is not None
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


def test_local_launch_url_and_recorded_speed():
    simulated = parse_qs(urlparse(launcher.launch_url()).query)
    assert simulated == {"source": ["websocket"], "ws": ["ws://127.0.0.1:8765/ws/telemetry"]}
    recorded = parse_qs(urlparse(launcher.launch_url("focus-bench-synthetic.csv", 2.0)).query)
    assert recorded["source"] == ["websocket"]
    endpoint = urlparse(recorded["ws"][0])
    assert endpoint.hostname == "127.0.0.1"
    assert parse_qs(endpoint.query) == {"recording": ["focus-bench-synthetic.csv"], "rate": ["2.0"], "loop": ["true"]}


@pytest.mark.parametrize("filename", ["../secret.csv", "sub/file.csv", "sub\\file.csv", "missing.csv", "", "commands.exe"])
def test_recording_paths_are_not_allowed(tmp_path, filename):
    with pytest.raises(ValueError):
        launcher.validate_recording(tmp_path, filename)


def test_synthetic_recording_is_available():
    launcher.validate_recording(DEPLOY.parent, "focus-bench-synthetic.csv")
    launcher.validate_recording(DEPLOY.parent, None)


def test_production_artifact_required(tmp_path):
    with pytest.raises(ValueError, match="prerendered frontend missing"):
        launcher.find_frontend(tmp_path)
    frontend = tmp_path / "frontend"
    frontend.mkdir()
    (frontend / "index.html").write_text("offline")
    with pytest.raises(ValueError):
        launcher.find_frontend(tmp_path)
    (frontend / "assets").mkdir()
    assert launcher.find_frontend(tmp_path) == frontend.resolve()


def test_occupied_port_is_not_taken_over(monkeypatch):
    class BusySocket:
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def settimeout(self, *_): pass
        def connect_ex(self, _): return 0
    monkeypatch.setattr(launcher.socket, "socket", lambda: BusySocket())
    with pytest.raises(ValueError, match="4173 is occupied"):
        launcher.ensure_ports_free()


def test_service_crash_restart_and_clean_exit(tmp_path):
    child = launcher.ManagedProcess("test-service", [sys.executable, "-c", "import time; time.sleep(60)"],
                                    tmp_path, dict(os.environ), tmp_path)
    child.start()
    first = child.process
    assert first is not None
    try:
        first.kill()
        first.wait(timeout=5)
        child.maintain(100.0)
        assert child.process is None
        child.maintain(101.9)
        assert child.process is None
        child.maintain(102.0)
        assert child.process is not None and child.process.pid != first.pid
        restarted = child.process
    finally:
        child.stop()
    assert restarted.poll() is not None
    assert child.log is None


def test_static_server_serves_local_assets_and_releases_port_on_shutdown(tmp_path):
    (tmp_path / "index.html").write_text('<script src="assets/local.js"></script>')
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/local.js").write_text("const offline = true;")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    options = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {}
    server = subprocess.Popen([sys.executable, str(DEPLOY / "serve_frontend.py"), "--directory", str(tmp_path), "--port", str(port)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **options)
    try:
        deadline = time.monotonic() + 5
        while True:
            try:
                with urlopen(f"http://127.0.0.1:{port}/", timeout=0.2) as response:
                    assert b"assets/local.js" in response.read()
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.05)
        with urlopen(f"http://127.0.0.1:{port}/assets/local.js") as response:
            assert response.read() == b"const offline = true;"
        server.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGTERM)
        assert server.wait(timeout=5) == 0
    finally:
        if server.poll() is None:
            server.kill()
            server.wait()
    with socket.socket() as probe:
        assert probe.connect_ex(("127.0.0.1", port)) != 0


@pytest.mark.parametrize("recording,origin", [(None, "simulated"), ("focus-bench-synthetic.csv", "recorded")])
def test_full_service_supervisor_stream_restart_and_stop(tmp_path, recording, origin):
    # Static-server lifecycle uses a fixture, not a claimed production bundle.
    frontend = tmp_path / "frontend"
    frontend.mkdir()
    (frontend / "index.html").write_text("offline fixture")
    (frontend / "assets").mkdir()
    output = tmp_path / "supervisor.log"
    stop_file = DEPLOY.parent / "logs/offline/stop.request"
    command = [sys.executable, str(DEPLOY / "offline_launcher.py"), "--no-browser", "--frontend-dir", str(frontend)]
    if recording:
        command.extend(["--recording", recording])
    env = dict(os.environ, TELEMETRY_RECORDING="focus-city-commute.json")

    def wait_for(check):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                value = check()
                if value:
                    return value
            except OSError:
                pass
            time.sleep(0.05)
        raise AssertionError(f"Local service did not recover: {output.read_text()}")

    def service_pid(name, previous=None):
        matches = re.findall(rf"Started {name} \(PID (\d+)\)", output.read_text())
        pid = int(matches[-1]) if matches else None
        return pid if pid is not None and pid != previous else None

    def health():
        with urlopen("http://127.0.0.1:8765/health", timeout=0.3) as response:
            return json.load(response)

    async def read_frame():
        async with connect("ws://127.0.0.1:8765/ws/telemetry", origin="http://127.0.0.1:4173") as websocket:
            return json.loads(await asyncio.wait_for(websocket.recv(), timeout=3))

    async def reject_other_origins():
        for denied in (None, "http://localhost:4173", "http://example.invalid"):
            with pytest.raises(InvalidStatus):
                async with connect("ws://127.0.0.1:8765/ws/telemetry", origin=denied):
                    pass

    with output.open("w") as log:
        supervisor = subprocess.Popen(command, stdout=log, stderr=log, env=env)
        try:
            assert wait_for(health)["dataOrigin"] == origin
            frame = asyncio.run(read_frame())
            assert frame["dataOrigin"] == origin
            assert frame["sequence"] == 1
            if recording:
                assert frame["speedMph"] == 0.0
                assert frame["rangeMiles"] is None
            asyncio.run(reject_other_origins())
            first_backend = wait_for(lambda: service_pid("backend"))
            os.kill(first_backend, signal.SIGTERM)
            wait_for(lambda: service_pid("backend", first_backend))
            assert wait_for(health)["dataOrigin"] == origin
            reconnected = asyncio.run(read_frame())
            assert reconnected["sequence"] == 1
            assert reconnected["dataOrigin"] == origin

            first_frontend = wait_for(lambda: service_pid("frontend"))
            os.kill(first_frontend, signal.SIGTERM)
            wait_for(lambda: service_pid("frontend", first_frontend))
            def frontend_ready():
                with urlopen("http://127.0.0.1:4173/", timeout=0.3) as response:
                    return response.read() == b"offline fixture"
            assert wait_for(frontend_ready)
            stop_file.touch()
            assert supervisor.wait(timeout=20) == 0
        finally:
            if supervisor.poll() is None:
                stop_file.touch()
                try:
                    supervisor.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    supervisor.kill()
                    supervisor.wait()
            stop_file.unlink(missing_ok=True)
    for port in (4173, 8765):
        with socket.socket() as probe:
            assert probe.connect_ex(("127.0.0.1", port)) != 0