"""OpenPet See-Through Zero-Tunnel Outbound Worker for Colab Pro+ (L4 / A100).

MIT License for OpenPet worker kit. Runs the local FastAPI `server.py`
decompose handler on loopback (`127.0.0.1`) and communicates exclusively via
outbound HTTPS polling to a configured relay (`SEETHROUGH_RELAY_URL`):
  - `GET  {relay}/worker/next`
  - `POST {relay}/worker/result/{job_id}`

No inbound SSH, ngrok, frp, or public port forwarding is opened.
All URLs, tokens, and modes MUST be provided via environment variables:
  SEETHROUGH_RELAY_URL          Required relay base URL (http:// or https://)
  SEETHROUGH_RELAY_TOKEN        Optional/recommended Bearer token for relay auth
  SEETHROUGH_MODE               "full" (default on L4/A100), "low-vram-rtx-8gb", or "mock"
  SEETHROUGH_API_TOKEN          Optional internal Bearer token for local FastAPI server
  SEETHROUGH_LOCAL_PORT         Loopback FastAPI port (default: 8788)
  SEETHROUGH_POLL_INTERVAL_SEC  Poll sleep interval in seconds (default: 1.5)
  SEETHROUGH_JOB_TIMEOUT_SEC    Local decompose timeout in seconds (default: 180)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import server as worker_server  # noqa: E402

SAFE_JOB_ID_RE = re.compile(r"^[a-zA-Z0-9._-]{1,128}$")


def sanitize_message(message: str, *secrets: str) -> str:
    text = str(message or "")
    for secret in secrets:
        if secret:
            text = text.replace(secret, "[REDACTED]")
    text = re.sub(r"Bearer\s+[A-Za-z0-9._~+/=-]+", "Bearer [REDACTED]", text, flags=re.IGNORECASE)
    return text


def validate_relay_url(raw_url: str) -> str:
    trimmed = str(raw_url or "").strip().rstrip("/")
    if not trimmed:
        raise ValueError("SEETHROUGH_RELAY_URL environment variable is required")
    parsed = urllib.parse.urlparse(trimmed)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("SEETHROUGH_RELAY_URL must be a valid http:// or https:// URL")
    if parsed.username or parsed.password:
        raise ValueError("SEETHROUGH_RELAY_URL must not embed credentials")
    return trimmed


def validate_job_id(raw_job_id: Any) -> str:
    job_id = str(raw_job_id or "").strip()
    if not SAFE_JOB_ID_RE.match(job_id) or job_id in (".", ".."):
        raise ValueError(f"Unsafe or missing job_id: {job_id!r}")
    return job_id


def resolve_default_colab_mode() -> str:
    explicit = os.environ.get("SEETHROUGH_MODE", "").strip().lower()
    if explicit in worker_server.VALID_MODES:
        return explicit
    hw = worker_server.get_hardware_info()
    if hw.get("device") == "cuda" and int(hw.get("vramMb", 0)) < 11000:
        return "low-vram-rtx-8gb"
    return "full"


def pick_free_loopback_port(preferred_port: int) -> int:
    if preferred_port > 0:
        return preferred_port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def http_json_request(
    url: str,
    *,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    bearer_token: str = "",
    extra_headers: Optional[Dict[str, str]] = None,
    timeout_sec: float = 30.0,
) -> tuple[int, Optional[Dict[str, Any]]]:
    headers: Dict[str, str] = {"Accept": "application/json"}
    if extra_headers:
        headers.update(extra_headers)
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"

    body_bytes: Optional[bytes] = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body_bytes = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=body_bytes, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            status = int(resp.status)
            raw = resp.read().decode("utf-8", errors="replace").strip()
            return status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace").strip()
        parsed = None
        if raw:
            try:
                parsed = json.loads(raw)
            except ValueError:
                parsed = {"detail": raw}
        return int(err.code), parsed


class LocalFastApiServer:
    """Runs `server.app` on loopback in a daemon thread with zero external tunnels."""

    def __init__(self, port: int = 8788, api_token: str = "") -> None:
        self.port = pick_free_loopback_port(port)
        self.api_token = api_token
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._uvicorn_server: Any = None
        self._thread: Optional[threading.Thread] = None

    def start(self, startup_timeout_sec: float = 30.0) -> None:
        import uvicorn

        config = uvicorn.Config(
            worker_server.app,
            host="127.0.0.1",
            port=self.port,
            log_level="warning",
        )
        self._uvicorn_server = uvicorn.Server(config)
        self._uvicorn_server.install_signal_handlers = lambda: None
        self._thread = threading.Thread(
            target=self._uvicorn_server.run,
            name="seethrough-local-fastapi",
            daemon=True,
        )
        self._thread.start()

        deadline = time.monotonic() + startup_timeout_sec
        while time.monotonic() < deadline:
            try:
                status, data = http_json_request(
                    f"{self.base_url}/health",
                    method="GET",
                    bearer_token=self.api_token,
                    timeout_sec=2.0,
                )
                if status == 200 and isinstance(data, dict) and data.get("ok"):
                    return
            except Exception:
                pass
            time.sleep(0.2)
        raise RuntimeError(f"Local FastAPI server failed to become healthy on {self.base_url}")

    def stop(self) -> None:
        if self._uvicorn_server is not None:
            self._uvicorn_server.should_exit = True
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=5.0)


def extract_job_fields(envelope: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not isinstance(envelope, dict) or not envelope:
        return None
    job = envelope.get("job") if isinstance(envelope.get("job"), dict) else envelope
    raw_id = job.get("jobId") or job.get("id")
    if not raw_id:
        return None
    job_id = validate_job_id(raw_id)
    inner = job.get("payload") if isinstance(job.get("payload"), dict) else job
    image_b64 = inner.get("imageBase64")
    if not isinstance(image_b64, str) or not image_b64:
        raise ValueError(f"Job {job_id} missing imageBase64")
    max_layers = inner.get("maxLayers", worker_server.DEFAULT_LAYERS)
    return {
        "jobId": job_id,
        "imageBase64": image_b64,
        "maxLayers": worker_server.clamp_max_layers(max_layers),
    }


def run_polling_loop(
    *,
    relay_url: str,
    relay_token: str,
    local_base_url: str,
    local_api_token: str,
    poll_interval_sec: float = 1.5,
    job_timeout_sec: float = 180.0,
    max_jobs: Optional[int] = None,
    stop_event: Optional[threading.Event] = None,
) -> int:
    shutdown = stop_event or threading.Event()
    processed = 0
    backoff_sec = poll_interval_sec

    hw = worker_server.get_hardware_info()
    mode = worker_server.get_worker_mode()
    worker_headers = {
        "X-Worker-Engine": "see-through",
        "X-Worker-Device": str(hw.get("device", "cpu")),
        "X-Worker-Mode": mode,
        "X-Worker-Vram-Mb": str(hw.get("vramMb", 0)),
    }

    while not shutdown.is_set():
        if max_jobs is not None and processed >= max_jobs:
            break

        try:
            status, payload = http_json_request(
                f"{relay_url}/worker/next",
                method="GET",
                bearer_token=relay_token,
                extra_headers=worker_headers,
                timeout_sec=30.0,
            )
            if status == 204 or (status == 200 and not extract_job_fields(payload)):
                backoff_sec = poll_interval_sec
                shutdown.wait(poll_interval_sec)
                continue
            if status >= 400:
                raise RuntimeError(f"Relay /worker/next returned HTTP {status}")

            job = extract_job_fields(payload)
            if job is None:
                shutdown.wait(poll_interval_sec)
                continue

            job_id = job["jobId"]
            backoff_sec = poll_interval_sec
            try:
                local_status, local_result = http_json_request(
                    f"{local_base_url}/v1/decompose",
                    method="POST",
                    payload={
                        "imageBase64": job["imageBase64"],
                        "maxLayers": job["maxLayers"],
                    },
                    bearer_token=local_api_token,
                    timeout_sec=job_timeout_sec,
                )
                if local_status != 200 or not isinstance(local_result, dict):
                    detail = local_result.get("detail") if isinstance(local_result, dict) else f"HTTP {local_status}"
                    raise RuntimeError(f"Local decompose failed: {detail}")

                res_status, _ = http_json_request(
                    f"{relay_url}/worker/result/{urllib.parse.quote(job_id, safe='')}",
                    method="POST",
                    payload={"ok": True, "jobId": job_id, "result": local_result},
                    bearer_token=relay_token,
                    timeout_sec=60.0,
                )
                if res_status >= 400:
                    raise RuntimeError(f"Relay /worker/result/{job_id} returned HTTP {res_status}")
            except Exception as job_exc:
                safe_err = sanitize_message(str(job_exc), relay_token, local_api_token)
                try:
                    http_json_request(
                        f"{relay_url}/worker/result/{urllib.parse.quote(job_id, safe='')}",
                        method="POST",
                        payload={"ok": False, "jobId": job_id, "error": safe_err},
                        bearer_token=relay_token,
                        timeout_sec=30.0,
                    )
                except Exception as report_exc:
                    print(
                        f"[colab-worker] Failed to report error for job {job_id}: "
                        f"{sanitize_message(str(report_exc), relay_token, local_api_token)}",
                        file=sys.stderr,
                    )
            processed += 1
        except Exception as loop_exc:
            safe_msg = sanitize_message(str(loop_exc), relay_token, local_api_token)
            print(f"[colab-worker] Poll error: {safe_msg}", file=sys.stderr)
            shutdown.wait(backoff_sec)
            backoff_sec = min(30.0, max(poll_interval_sec, backoff_sec * 1.5))

    return processed


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenPet See-Through Zero-Tunnel Outbound Worker")
    parser.add_argument("--once", action="store_true", help="Exit after handling one job")
    parser.add_argument("--max-jobs", type=int, default=None, help="Maximum jobs before exiting")
    args = parser.parse_args()

    mode = resolve_default_colab_mode()
    os.environ["SEETHROUGH_MODE"] = mode

    relay_url = validate_relay_url(os.environ.get("SEETHROUGH_RELAY_URL", ""))
    relay_token = os.environ.get("SEETHROUGH_RELAY_TOKEN", "").strip()
    local_api_token = worker_server.get_expected_token()
    local_port = int(os.environ.get("SEETHROUGH_LOCAL_PORT", "8788"))
    poll_interval = max(0.2, min(60.0, float(os.environ.get("SEETHROUGH_POLL_INTERVAL_SEC", "1.5"))))
    job_timeout = max(10.0, min(600.0, float(os.environ.get("SEETHROUGH_JOB_TIMEOUT_SEC", "180"))))

    stop_event = threading.Event()

    def _handle_sig(_signum: int, _frame: Any) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)

    local_server = LocalFastApiServer(port=local_port, api_token=local_api_token)
    local_server.start()
    hw = worker_server.get_hardware_info()
    print(
        f"[colab-worker] Local FastAPI ready on {local_server.base_url} "
        f"(mode={mode}, device={hw['device']}, vramMb={hw['vramMb']}); "
        f"polling outbound relay..."
    )
    try:
        max_jobs = 1 if args.once else args.max_jobs
        run_polling_loop(
            relay_url=relay_url,
            relay_token=relay_token,
            local_base_url=local_server.base_url,
            local_api_token=local_api_token,
            poll_interval_sec=poll_interval,
            job_timeout_sec=job_timeout,
            max_jobs=max_jobs,
            stop_event=stop_event,
        )
    finally:
        local_server.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
