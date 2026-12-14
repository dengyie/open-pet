# PSD2Live Cubism Exporter (Example Plugin)

An optional OpenPet creator-tools plugin that bridges OpenPet `openpet-rig-v1` rig packs and layered `.psd` files to an operator-installed external **`psd2live`** CLI to export Live2D Cubism outputs (`.moc3`, `.cmo3`, `.model3.json`).

## MIT / GPL-3.0 Isolation Boundary

- **OpenPet core and this plugin remain MIT-licensed.**
- **No GPL-3.0 code, weights, or binaries are bundled or vendored** into OpenPet.
- All communication with `psd2live` crosses an explicit **OS subprocess boundary** (`child_process.spawn` with `shell: false`, `windowsHide: true`, and argument arrays only) targeting an operator-installed external executable or script configured via plugin settings (`cliPath`) or `OPENPET_PSD2LIVE_CLI`.
- Because `entries.commands` spawn native subprocesses outside the JS VM sandbox, OpenPet requires explicit operator approval (`nativeExecutionApproved`) before running these commands from the desktop host.

## Commands

- `check-runtime`: probes whether the configured external `psd2live` executable is present and runnable (passes `--version` or `probeArg`), returning `{ ok, available, cliPath, version, licenseBoundary: "external-gpl3-process", error? }`. Missing executables return `{ ok: true, available: false }` cleanly.
- `export-cubism`: accepts either an existing `psdPath` or an OpenPet `openpet-rig-v1` `packDir` / `rigPath`. For rig packs, it decodes the PNG layers in pure Node (`zlib`), assembles a temporary layered 8-bit RGBA `.psd` file, invokes the external `psd2live` CLI (`--input`, `--output`, optional `--model-name`, `--scale`, `--fps`), locates `.moc3`, `.cmo3`, and `.model3.json` artifacts, and deletes the temporary `.psd` in `finally` unless `keepTempPsd` is enabled.

## Usage (CLI or JSON stdin)

```bash
# Probe external runtime
node ./commands/check-runtime.js --cli-path /path/to/psd2live

# Export an OpenPet rig pack to Cubism
node ./commands/export-cubism.js \
  --cli-path /path/to/psd2live \
  --pack-dir /path/to/openpet-rig-pack \
  --output /path/to/cubism-out \
  --model-name my-mascot \
  --scale 1 \
  --fps 30
```

## Package Layout

```text
psd2live-exporter/
├── plugin.json
├── config.schema.json
├── index.js
├── README.md
├── commands/
│   ├── check-runtime.js
│   └── export-cubism.js
└── lib/
    └── psd2live-bridge.js
```
