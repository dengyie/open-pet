# OpenPet See-Through GPU Worker & Colab Pro+ Zero-Tunnel Kit

HTTP worker for OpenPet 2.0's single-image semantic layer decomposition (`live2d-rig` and `skeleton-spine` pipelines), powered by SIGGRAPH 2026 [`shitagaki-lab/see-through`](https://github.com/shitagaki-lab/see-through).

## Licensing & Attribution

- **OpenPet Worker Wrapper (`server.py`, `colab_worker.py`, `colab_quickstart.ipynb`)**: MIT License.
- **Upstream Model (`shitagaki-lab/see-through`)**: Apache-2.0 License.
- **Model Weights**: Never committed to this repository; downloaded at runtime from `SEETHROUGH_MODEL_ID` (default `shitagaki-lab/see-through-v1`).
- **Secrets**: Never hardcode API tokens, relay URLs, hostnames, or credentials. All configuration is passed via environment variables or OpenPet's `SecretService`.

---

## HTTP Contract

| Endpoint | Method | Auth | Request / Response |
| --- | --- | --- | --- |
| `/health` | `GET` | `Authorization: Bearer <SEETHROUGH_API_TOKEN>` (when configured) | `{ "ok": true, "engine": "see-through", "device": "cuda\|mps\|cpu", "vramMb": 8192, "freeVramMb": 7400, "mode": "full\|low-vram-rtx-8gb\|mock", "modelStatus": "loaded\|unloaded\|mock" }` |
| `/v1/decompose` | `POST` | `Authorization: Bearer <SEETHROUGH_API_TOKEN>` (when configured) | Request: `{ "imageBase64": "...", "maxLayers": 23 }` (`<= 16,000,000` bytes, `maxLayers` clamped `1..32`)<br>Response: `{ "canvas": { "width", "height" }, "landmarks": { "headCenter", "eyeL", "eyeR", "mouth", "neck", "torsoCenter", "pelvis" }, "layers": [{ "id", "name", "role", "x", "y", "width", "height", "zIndex", "opacity", "visible", "pngBase64" }] }` |

---

## Option A: Local RTX 3070 8GB Setup (`low-vram-rtx-8gb`)

Use `SEETHROUGH_MODE=low-vram-rtx-8gb` on 8 GB GPUs. This loads weights in `fp16`, enables `enable_sequential_cpu_offload()`, attention/VAE slicing, and caps default inference side length to `768` px.

```bash
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1

pip install -r tools/see-through-worker/requirements.txt
pip install git+https://github.com/shitagaki-lab/see-through.git

# Set a strong random bearer token before starting
export SEETHROUGH_API_TOKEN="<your-random-bearer-token>"
export SEETHROUGH_MODE="low-vram-rtx-8gb"
export SEETHROUGH_HOST="127.0.0.1"
export SEETHROUGH_PORT="8788"

python tools/see-through-worker/server.py
```

Windows PowerShell equivalent:

```powershell
$env:SEETHROUGH_API_TOKEN = "<your-random-bearer-token>"
$env:SEETHROUGH_MODE = "low-vram-rtx-8gb"
$env:SEETHROUGH_HOST = "127.0.0.1"
$env:SEETHROUGH_PORT = "8788"
python tools/see-through-worker/server.py
```

### Zero-GPU Mock Smoke Mode

To verify the OpenPet connection and end-to-end auto-rigging without a GPU or model weights (requires only `fastapi`, `uvicorn`, `pydantic`, `pillow`):

```bash
SEETHROUGH_MODE=mock SEETHROUGH_API_TOKEN="<your-random-bearer-token>" python tools/see-through-worker/server.py
```

---

## Option B: Colab Pro+ A100 / L4 Zero-Tunnel Setup

`colab_worker.py` avoids inbound SSH, ngrok, or frp tunnels. Instead, Colab starts the FastAPI handler locally on `127.0.0.1` and polls your HTTPS relay via outbound requests:

- `GET  {SEETHROUGH_RELAY_URL}/worker/next` (with `Authorization: Bearer <SEETHROUGH_RELAY_TOKEN>`)
- `POST {SEETHROUGH_RELAY_URL}/worker/result/{job_id}` (with `Authorization: Bearer <SEETHROUGH_RELAY_TOKEN>`)

### Quickstart

1. Open `tools/see-through-worker/colab_quickstart.ipynb` in Google Colab and choose an **L4 (24 GB)** or **A100 (40 GB / 80 GB)** runtime.
2. Store `SEETHROUGH_RELAY_URL` (e.g. `https://<your-relay-host>`) and `SEETHROUGH_RELAY_TOKEN` in **Colab Secrets**.
3. Run all cells; `SEETHROUGH_MODE` defaults to `"full"` on L4/A100 GPUs.

CLI usage inside any cloud GPU container:

```bash
export SEETHROUGH_MODE="full"
export SEETHROUGH_RELAY_URL="https://<your-relay-host>"
export SEETHROUGH_RELAY_TOKEN="<your-relay-bearer-token>"
python tools/see-through-worker/colab_worker.py
```

---

## Connecting in OpenPet Control Center

1. Open **OpenPet Control Center -> Service -> Live2D & Rig Worker**.
2. Set **See-through GPU Worker URL** to your worker base URL (for example `http://127.0.0.1:8788` for local RTX 3070, or `https://<your-relay-host>` for a relay endpoint).
3. Set **Rig Worker 超时 (ms)** (recommended `180000` for GPU inference).
4. Enter **Rig Worker Bearer Token** matching `SEETHROUGH_API_TOKEN` (stored encrypted in Shell `SecretService`, never written plaintext to `settings.json`).
5. Click **测试连接** (calls `POST /settings/rig-worker/test` -> probes `GET /health`), confirm `ok` + `device` + `mode`, then click **保存 Rig Worker**.

For Creator Studio CLI / plugin runs, you can also pass environment variables directly:

```bash
export OPENPET_SEETHROUGH_URL="http://127.0.0.1:8788/v1/decompose"
export OPENPET_SEETHROUGH_TOKEN="<your-random-bearer-token>"
```

---

## Environment Variables Reference

| Variable | Default | Description |
| --- | --- | --- |
| `SEETHROUGH_API_TOKEN` | `""` (disabled) | Bearer token checked via `hmac.compare_digest` on `/health` and `/v1/decompose` |
| `SEETHROUGH_MODE` | `low-vram-rtx-8gb` (`full` in `colab_worker.py` on >=11GB VRAM) | `full`, `low-vram-rtx-8gb`, or `mock` |
| `SEETHROUGH_MODEL_ID` | `shitagaki-lab/see-through-v1` | HuggingFace model ID or local weights path |
| `SEETHROUGH_HOST` | `127.0.0.1` | FastAPI bind host |
| `SEETHROUGH_PORT` | `8788` | FastAPI bind port |
| `SEETHROUGH_RESOLUTION` | `768` (`low-vram-rtx-8gb`) / `1024` (`full`) | Max input side length during inference |
| `SEETHROUGH_PRELOAD` | `0` | Set to `1` to load model weights during FastAPI startup |
| `SEETHROUGH_RELAY_URL` | `""` (required for `colab_worker.py`) | Outbound polling relay base URL (`http://` or `https://`) |
| `SEETHROUGH_RELAY_TOKEN` | `""` | Bearer token for outbound relay polling |
| `SEETHROUGH_LOCAL_PORT` | `8788` | Loopback FastAPI port used internally by `colab_worker.py` |
| `SEETHROUGH_POLL_INTERVAL_SEC` | `1.5` | Seconds between empty `/worker/next` polls |
| `SEETHROUGH_JOB_TIMEOUT_SEC` | `180` | Max seconds for a single local `/v1/decompose` call |
