# Secret enforcement kit

- Hooks live in `githooks/` (standard kit layout); `install-hooks.sh` sets
  `core.hooksPath=githooks`, failing fast if gitleaks is missing (skipped in CI).
- `pre-commit` runs `gitleaks protect --staged`; `pre-push` runs
  `scripts/security/scan-push-range.sh`, scanning only the commits the push
  transfers; both exit 1 on findings. Full history stays covered by CI
  (`.github/workflows/security.yml`) as the backstop.
- Remediation: real secrets from AWS SSM at runtime; test material generated
  at runtime; CI mirror in `.github/workflows/security.yml`.

## Production repo

# Security kit
Enforces the house rule: no secret-shaped material (real, test, or synthetic) in code or git history, ever. Real credentials are fetched from AWS SSM at runtime; test crypto material is generated at runtime.
- Install: `scripts/security/install-hooks.sh` (requires gitleaks on PATH).
- `githooks/pre-commit` scans staged changes; `githooks/pre-push` scans the
  pushed range (the commits the push transfers); CI
  (`.github/workflows/security.yml`) remains the full-history backstop.
- CI (`.github/workflows/security.yml`) runs `gitleaks detect` on every push and PR (gitleaks pinned to v8.30.1).
- A finding blocks the operation: remove the material — or purge history with `git filter-repo` — and use runtime generation instead.
