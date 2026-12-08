# Windows x64 Self-Signed Authenticode Integrity Check (2026-12-08)

- **Recorded at**: `2026-12-08T10:19:12Z`
- **Target binary copy**: Temp copy of `release/win-unpacked/OpenPet.exe` (`electron@42.4.0`, `win32-x64`, unpacked via local `<local-electron-42.4.0-runtime-dist>` equivalent `electronDist`)
- **Scope & Honesty Boundary**:
  - This verifies local Windows PE Authenticode embedding and SHA-256 signature-integrity mechanics matching `.github/workflows/release.yml` (`Get-AuthenticodeSignature` check).
  - The ephemeral certificate (`CN=OpenPet Local Self-Signed Verification`) was created only in `Cert:\CurrentUser\My` and intentionally **not** installed into `Cert:\CurrentUser\Root` (so Windows reports `Status: UnknownError` for untrusted self-signed root while confirming no `NotSigned`, `HashMismatch`, `NotTrusted`, or `PublisherMismatch`). Both the temp binary copy and ephemeral certificate were removed after verification.
  - This check **does not** replace a production CA-issued code-signing certificate or Windows SmartScreen reputation/trust.

## Observed Measurements

| Metric | Value |
| --- | --- |
| Unsigned `Get-AuthenticodeSignature.Status` | `NotSigned` |
| Unsigned SHA-256 | `7E51C6F1C75B25CDC567167BC0711918AA4EDDCE9F154A019B67915AD1CAFB0E` |
| Signed `SignatureType` | `Authenticode` |
| Signed `Get-AuthenticodeSignature.Status` | `UnknownError` (untrusted self-signed root; integrity valid) |
| Signer Subject | `CN=OpenPet Local Self-Signed Verification` |
| Signature Algorithm | `sha256RSA` |
| Ephemeral Cert Thumbprint Prefix | `8E7CB0CA` (removed from `Cert:\CurrentUser\My`) |
| Signed SHA-256 | `6D26E413B75A5F6AD88B4168502EDCC2C4FF727A532881289D0AB06734646A3F` |
