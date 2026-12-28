# AGENTS.md

**Motion In Ocean** is a Docker-first Raspberry Pi CSI camera streaming solution with multi-node management.

This file provides guidance for AI coding agents working on motion-in-ocean. For human contributors, see [CONTRIBUTING.md](CONTRIBUTING.md) and [README.md](README.md).

---

## Project Overview

Motion In Ocean enables reliable, stateless camera streaming for Raspberry Pi in containerized environments (Docker/Docker Compose). It supports:

- **Webcam Mode** (port 8000): Streams camera output via MJPEG, exposes REST API for settings and actions
- **Management Mode** (port 8001): Hub that discovers and manages remote webcam nodes, aggregates status, manages node registry
- **Auto-Discovery**: Webcam nodes self-register with management hub via bearer-token-authenticated announcements
- **Multi-Host**: Hub-and-spoke architecture for distributed deployments across multiple Raspberry Pi platforms

**Domain**: IoT/Edge Computing, camera streaming, homelab integration (Home Assistant, OctoPrint, etc.)

**Tech Stack**:

- Python 3.10+ (3.11+ recommended)
- Flask (lightweight HTTP API)
- Picamera2 / libcamera (modern RPi camera support)
- Docker / Docker Compose (all deployments containerized)
- TypeScript/HTML/CSS (web UI for streaming viewer and management dashboard)

---

## Architecture

### Two Deployable Modes

**Webcam Mode** processes camera frames and streams video:

```
[Picamera2 Hardware] → [FrameBuffer] → [MJPEG Encoder] → [HTTP /stream.mjpg endpoint]
                            ↓
                      [StreamStats]
                            ↓
                      [REST API: /api/status, /api/settings]
```

Files: [pi_camera_in_docker/modes/webcam.py](pi_camera_in_docker/modes/webcam.py)

**Management Mode** aggregates remote nodes:

```
[Browser/Client] → [Management Hub] → [Node Registry] → [HTTP to /api/status on remote nodes]
                        ↓
                  [DiscoveryAnnouncer listener]
                  (receives self-registration from webcam nodes)
```

Files: [pi_camera_in_docker/management_api.py](pi_camera_in_docker/management_api.py), [pi_camera_in_docker/discovery.py](pi_camera_in_docker/discovery.py)

### Configuration Precedence

1. Environment variables (set at container startup) — **highest priority**
2. Persisted JSON settings (`/data/application-settings.json`) — runtime overrides
3. Schema defaults — fallback values

See [pi_camera_in_docker/runtime_config.py](pi_camera_in_docker/runtime_config.py) and [pi_camera_in_docker/application_settings.py](pi_camera_in_docker/application_settings.py).

### Key Modules

| Module                          | Purpose                                               |
| ------------------------------- | ----------------------------------------------------- |
| **main.py**                     | Flask app, mode detection, initialization             |
| **modes/webcam.py**             | Camera capture, frame buffer, MJPEG streaming         |
| **management_api.py**           | Node registry, discovery endpoints, SSRF validation   |
| **discovery.py**                | DiscoveryAnnouncer daemon thread (self-registration)  |
| **settings_api.py**             | `/api/settings` GET/PATCH endpoints, schema           |
| **shared.py**                   | Common routes: `/health`, `/ready`, `/metrics`        |
| **application_settings.py**     | Atomic file-based settings persistence                |
| **runtime_config.py**           | Environment-based config loading, merging             |
| **feature_flags.py**            | Runtime feature flag registry (currently mock camera) |
| **config_validator.py**         | Runtime config validation with helpful error hints    |
| **settings_schema.py**          | JSON schema for all editable settings                 |
| **transport_url_validation.py** | SSRF protection, URL safeguarding                     |
| **logging_config.py**           | Structured JSON logging setup                         |

Files: [pi_camera_in_docker/](pi_camera_in_docker/)

---

## Programmatic capability parity

- For each meaningful user-visible data read or domain action, provide a documented, typed, tested programmatic equivalent where appropriate. Share domain logic, validation, and authorization across callers. Do not weaken authorization, expose privileged operations outside existing authorization/trust boundaries, or add endpoints for presentation-only behavior. New features should demonstrate parity or document a concise rationale.
- Existing REST/OpenAPI routes define programmatic access; keep embedded UIs on those routes and preserve the established bearer-token and mode boundaries.

## Dev Environment Setup

### Prerequisites

- Python 3.10+ (3.11+ recommended)
- Docker + Docker Compose
- Node.js 26 or newer (matches CI frontend tooling)
- Git

### Initial Setup

```bash
# Clone
git clone https://github.com/CyanAutomation/motioninocean.git
cd motioninocean

# Create virtual environment
python3 -m venv .venv
source .venv/bin/activate

# Install dev dependencies
pip install -r requirements-dev.txt

# Install locked Node.js dependencies
npm ci

# Setup pre-commit hooks
make pre-commit
```

### View All Available Commands

```bash
make help
```

---

## Build & Run Commands

### Local Development (Mock Camera)

Run the Flask app locally with mock camera (no hardware required):

```bash
# Terminal 1: Start Flask app in webcam mode with mock camera
make run-mock
# Opens at http://localhost:8000

# Terminal 2: Run tests
make test

# Terminal 3: Check code quality
make lint
make format
make type-check
make security
```

### Docker Build

```bash
# Build image (mock support included; runtime toggles via MIO_MOCK_CAMERA)
make docker-build

# Build production-tagged image (same build profile)
make docker-build-prod

# Build all variants
make docker-build-all

# Run container
make docker-run
```

### Docker Compose Deployments

See [containers/README.md](containers/README.md) for directory-based deployments (recommended).

**Quick start (webcam mode with mock camera, testing only):**

```bash
cd containers/motion-in-ocean-webcam
docker compose -f docker-compose.yaml -f docker-compose.mock.yaml up -d
```

**Quick start (webcam mode, real camera):**

```bash
cd containers/motion-in-ocean-webcam
docker compose up -d
```

**Quick start (management mode, hub):**

```bash
cd containers/motion-in-ocean-management
docker compose up -d
```

---

## Code Quality and Style

### Linting & Formatting

**Linter**: [Ruff](https://docs.astral.sh/ruff/) (Python code analysis)

```bash
# Check for lint violations
make lint

# Auto-fix violations
make lint-fix
```

**Formatter**: Ruff format (automatic code formatting)

```bash
# Auto-format all source code
make format
```

### Type Checking

**Tool**: [mypy](http://mypy-lang.org/) (static type analysis)

```bash
# Run type checker
make type-check
```

Expected: All files in `pi_camera_in_docker/` and `tests/` pass strict type checking.

### Security Checks

**Tool**: [Bandit](https://bandit.readthedocs.io/) (security-focused linter)

```bash
# Run security scanner
make security
```

Expected: No critical vulnerabilities. Warnings require review.

### Code Style Guidelines

- **Imports**: Organized groups (stdlib → third-party → local), sorted alphabetically within groups
- **Type hints**: Required for all public functions, class methods, and module-level variables
- **Line length**: Max 100 characters (enforced by Ruff)
- **Quote style**: Double quotes for strings (enforced by Ruff)
- **Naming**: `snake_case` for functions/variables, `PascalCase` for classes, `UPPERCASE` for constants

#### Documentation Requirements

**Python (Google-Style Docstrings)**

All public functions, classes, and methods must have Google-style docstrings with:

- Brief one-line description
- Detailed description (if needed)
- Args section: Parameter names, types, descriptions
- Returns section: Type and description
- Raises section: Exception types that can be raised
- Examples or Notes for complex logic

```python
"""Module for camera frame capture and streaming."""

from typing import Optional

from pi_camera_in_docker.shared import register_routes


def capture_frame(timeout_ms: Optional[int] = None) -> bytes:
    """Capture a single frame from camera.

    Acquires a frame from the camera hardware via picamera2 and encodes
    to JPEG format at the configured quality setting.

    Args:
        timeout_ms: Maximum wait time in milliseconds. If None, uses default
            from application settings. Must be greater than 0.

    Returns:
        JPEG-encoded frame bytes ready for streaming.

    Raises:
        RuntimeError: If camera is not initialized or frame capture fails.
        TimeoutError: If frame not ready within timeout_ms.
    """
    # Implementation
```

**Frontend TypeScript**

Browser source is authored in `frontend/src/` and compiled to
`pi_camera_in_docker/static/js/`. Use explicit parameter and return types in TypeScript
signatures. Add JSDoc comments to explain purpose, behavior, side effects, and errors; avoid
duplicating types in JSDoc tags. Tests in `tests/frontend/` are TypeScript files run with `tsx`.

```typescript
/**
 * Fetch stream metadata from remote node.
 *
 * Queries /api/status endpoint with bearer token authentication.
 * Includes automatic retry with exponential backoff on network errors.
 *
 * @throws {Error} If node unreachable after retries or auth fails.
 */
async function fetchNodeStatus(
  nodeId: string,
  baseUrl: string,
  authToken: string,
): Promise<NodeStatus> {
  // Implementation
}
```

---

## Testing Instructions

### Test Suite Overview

- **Unit tests**: Fast, isolated, mock dependencies
- **Integration tests**: Real Flask app, mock camera, e2e flows
- **Frontend tests and UI review**: Node-based frontend unit tests plus manual review of the streaming viewer and management dashboard

Camera lifecycle unit tests can use `tests/fake_camera.py` to exercise the Picamera2 setup path
without physical hardware. `MIO_MOCK_CAMERA=true` instead tests the synthetic-frame stream path.
Only tests that require physical hardware should use the `requires_camera_hardware` marker.

### Run Tests

```bash
# Run all tests
make test

# Run unit tests only
make test-unit

# Run integration tests only
make test-integration
```

### Test Structure

```
tests/
├── unit/                          # Unit tests (mocked dependencies)
│   ├── test_application_settings.py
│   ├── test_config_validator.py
│   ├── test_feature_flags.py
│   └── ...
├── integration/                   # Integration tests (real Flask app, mock camera)
│   ├── test_webcam_api.py
│   ├── test_management_api.py
│   ├── test_discovery.py
│   └── ...
└── conftest.py                    # Shared fixtures
```

### Writing Tests

**Pattern 1: Unit test with fixture**

```python
def test_feature_flag_default_value():
    """Feature flag returns default when not set."""
    flags = get_feature_flags(env_overrides={})
    assert flags.is_enabled("mock_camera") is False
```

**Pattern 2: Integration test with mock Flask app**

```python
def test_health_endpoint(app_client):
    """GET /health returns 200 with status=ok."""
    response = app_client.get("/health")
    assert response.status_code == 200
    assert response.json["status"] == "ok"
```

**Pattern 3: Setting-persistence test**

```python
def test_settings_patch_persisted(tmp_path, app_client):
    """PATCH /api/settings persists to JSON file."""
    # Patch setting
    response = app_client.patch(
        "/api/settings",
        json={"camera": {"resolution": "1280x720"}},
    )
    assert response.status_code == 200
    # Verify persistence
    settings = ApplicationSettings(settings_file=tmp_path / "settings.json")
    assert settings.camera_resolution == "1280x720"
```

### Mock Camera (No Hardware)

Mock mode (`MIO_MOCK_CAMERA=true`) repeatedly publishes JPEG frames generated from the bundled Mio
artwork by `mock_stream_renderer.py`.

Enable in tests or dev:

```bash
# Run with mock camera
export MIO_MOCK_CAMERA=true
make run-mock

# Or in docker-compose
docker compose -f docker-compose.yaml -f docker-compose.mock.yaml up -d
```

### Pre-Commit Checks

Before commit, verify:

```bash
# Run full CI suite locally (same as CI)
make ci

# Or individually:
make lint
make type-check
make security
make test
```

These checks are also enforced by GitHub Actions CI pipeline.

For frontend TypeScript/JavaScript changes, stage the intended files and run:

```bash
npm ci
npm run fallow:audit -- --staged --gate new-only
```


Before pushing or declaring the PR ready, also audit the full proposed PR delta (including previously committed changes), using the same installed tool and scope. Use the lockfile-installed Fallow `4.0.1` under Node `26` or newer. Set `TARGET_BRANCH` to the actual PR target branch before running the commands (for example, `main` or `develop`). Refresh the target branch, resolve its exact commit and one unique merge base, and resolve the full checked-out head from the repository root:

```sh
: "${TARGET_BRANCH:?Set TARGET_BRANCH to the actual PR target branch}" &&
  git fetch --no-tags origin "refs/heads/$TARGET_BRANCH" &&
  target_sha=$(git rev-parse --verify 'FETCH_HEAD^{commit}') &&
  base=$(bash scripts/resolve-fallow-merge-base.sh "$target_sha") &&
  head=$(git rev-parse --verify 'HEAD^{commit}') &&
  npm run --silent fallow:audit -- --base "$base" --gate new-only --format json --quiet
```

Do not confuse a successful staged audit with a clean full-PR audit. Report the actual verdict (clean, warnings, introduced findings, or execution error), distinguishing new findings from inherited findings. Fix or explain new findings without weakening tests or adding broad suppressions; if the target or audit cannot be resolved, report that limitation instead of claiming a pass. CI reporting is advisory; its green job status alone is not proof of a clean audit.

The PR audit job installs with `npm ci --ignore-scripts` and verifies the declared, locked, installed, and executable Fallow versions are all exactly `4.0.1`. The reporter keeps a real Fallow `3.59.1` schema-15 fixture and validates Fallow `4.0.1` protocol-1/schema-1 output, required analysis sections, attribution, diagnostics, gate outcomes, raw verdict and exit-code agreement. Missing or degraded analysis, an invalid or ambiguous merge base, a mismatched head, or an unretained validated report is an execution error.

The `.fallowrc.json` v4 migration was generated with `fallow migrate v4 --preserve-v3-defaults`. Keep the current entry paths, health thresholds, error/warning severities and the v3 duplication file set. The v3 duplication threshold `0` disabled the percentage gate; the v4 default also leaves that gate disabled. Do not lower the explicit rule severities or broaden ignores to clear findings. The v4 CLI also backs the existing coverage-aware frontend health report; its two measured-coverage runs and flags remain unchanged.

Fix or explain new findings, report the raw verdict and exit status, and keep unrelated historical findings out of the change. Exit 2 means the audit could not complete. The PR audit is advisory and compares against the actual merge base. Python, Docker, existing frontend tests and security gates remain unchanged. Frontend TypeScript roots explicitly match the four Flask template script entry points, while generated static assets retain their existing treatment. Verify new orphan detection without broadening exclusions. CI retains only a bounded, sanitized exact-head report artifact for seven days.

---

## REST API Patterns

### Authentication

Two bearer token mechanisms:

1. **Webcam token** (`WEBCAM_CONTROL_PLANE_AUTH_TOKEN` env var)
   - Protects: `/api/status`, `/health`, `/ready`, `/metrics`, `/api/actions/*` in webcam mode
   - Used by: Management hub when probing remote nodes

2. **Management token** (`MANAGEMENT_AUTH_TOKEN` env var)
   - Protects: `/api/nodes/*`, `/api/discovery/*` in management mode
   - Used by: Browser operator, node self-registration

Example request:

```bash
curl -H "Authorization: Bearer <token>" http://localhost:8000/api/status
```

### Common Endpoints

**Universal (both modes):**

```
GET  /health              → {"status": "ok"}
GET  /ready               → {"status": "ready"} / {"status": "not_ready"}
GET  /metrics             → Prometheus-style metrics
GET  /api/docs            → Swagger UI (HTML, no auth required)
GET  /openapi.json        → OpenAPI 3.0 spec as JSON (no auth required)
```

**Webcam mode:**

```
GET  /stream.mjpg         → MJPEG video stream
GET  /api/status          → {"status": "ok"|"degraded", "stream_available": bool, ...}
GET  /api/settings/schema → JSON schema describing all settings
PATCH /api/settings       → Update settings (persisted to JSON)
POST /api/settings/reset  → Revert to environment defaults
POST /api/actions/{action}→ Execute control-plane action
```

**Management mode:**

```
POST /api/discovery/announce       → Receive node self-registration
GET  /api/nodes                    → List all registered nodes
POST /api/nodes                    → Create new node
GET  /api/nodes/{id}               → Get node details
PATCH /api/nodes/{id}              → Update node
DELETE /api/nodes/{id}             → Remove node
POST /api/nodes/{id}/actions/{action} → Proxy action to remote node
```

### Response Format

All responses use JSON with consistent structure:

**Success (2xx):**

```json
{
  "status": "ok",
  "data": {/* response-specific data */}
}
```

**Error (4xx/5xx):**

```json
{
  "error": "ERROR_CODE",
  "message": "Human-readable error description"
}
```

---

## Settings & Configuration

### Settings Schema

New settings must be defined in [pi_camera_in_docker/settings_schema.py](pi_camera_in_docker/settings_schema.py):

```python
SETTINGS_SCHEMA = {
    "camera": {
        "type": "object",
        "properties": {
            "resolution": {"type": "string", "default": "640x480"},
            "fps": {"type": "integer", "default": 24, "minimum": 1, "maximum": 120},
        },
    },
}
```

Then reference in [pi_camera_in_docker/runtime_config.py](pi_camera_in_docker/runtime_config.py) for precedence handling.

### Environment Variables

Key environment variables:

**Camera:**

- `MIO_RESOLUTION` (default: 640x480)
- `MIO_FPS` (default: 24)
- `MIO_JPEG_QUALITY` (1-100, default: 90)
- `MIO_MAX_STREAM_CONNECTIONS` (default: 10)

**Discovery:**

- `MIO_DISCOVERY_ENABLED` (default: false)
- `MIO_DISCOVERY_MANAGEMENT_URL` (example: <http://management-hub:8001>)
- `MIO_DISCOVERY_TOKEN` (discovery authentication token)
- `MIO_DISCOVERY_INTERVAL_SECONDS` (default: 30)

**Security:**

- `MIO_WEBCAM_CONTROL_PLANE_AUTH_TOKEN` (bearer token for protected webcam APIs)
- `MIO_MANAGEMENT_AUTH_TOKEN` (bearer token for management hub)
- `MIO_ALLOW_PRIVATE_IPS` (allow private node addresses in management mode, default: false)

**Advanced:**

- `MIO_APP_MODE` (webcam|management, default: webcam)
- `MIO_BIND_HOST` (default: 127.0.0.1, set to 0.0.0.0 for network access)
- `MIO_PORT` (default: 8000; Compose maps management mode to host port 8001)
- `MIO_PERFORMANCE_PROFILE` (select a supported resource profile)
- `MIO_MOCK_CAMERA` (true to use mock frames instead of camera hardware)
- `MIO_API_TEST_MODE_ENABLED` (true for deterministic testing)

---

## Security Considerations

### SSRF Protection

Management mode validates all outbound node URLs before proxying requests:

```python
# File: pi_camera_in_docker/transport_url_validation.py
def validate_url_for_management_mode(url: str) -> bool:
    """Reject localhost, private IPs, link-local, metadata endpoints."""
    # Blocks:
    # - 127.0.0.1, ::1 (localhost)
    # - 192.168.x.x, 10.x.x.x, 172.16-31.x.x (RFC1918)
    # - 169.254.x.x (link-local)
    # - 169.254.169.254 (AWS metadata)
    # etc.
    #
    # Override: Set MOTION_IN_OCEAN_ALLOW_PRIVATE_IPS=true (internal networks only!)
```

**When adding node URL handling**, always:

1. Validate URLs through `validate_url_for_management_mode()`
2. Document why if bypassing SSRF checks
3. Ensure private IP allowance is opt-in via env var

### Authentication Boundaries

See [docs/guides/DEPLOYMENT.md#authentication-boundaries-and-headers](docs/guides/DEPLOYMENT.md#authentication-boundaries-and-headers) for detailed token flows.

**Three token paths:**

| Path                            | Token                             | Used For                          |
| ------------------------------- | --------------------------------- | --------------------------------- |
| Browser → Management            | `MANAGEMENT_AUTH_TOKEN`           | Protecting `/api/nodes/*`         |
| Webcam → Management (discovery) | `DISCOVERY_TOKEN`                 | Validating node self-registration |
| Management → Webcam             | `WEBCAM_CONTROL_PLANE_AUTH_TOKEN` | Probing remote `/api/status`      |

### Bearer Token Generation

```bash
# Generate strong random token (example)
openssl rand -hex 32
# Output: a3f8b9c2d7e1f4a6b8c9d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f
```

---

## UI Development & Testing

### Web UI

Frontend assets in [pi_camera_in_docker/static](pi_camera_in_docker/static) and [pi_camera_in_docker/templates](pi_camera_in_docker/templates):

```
frontend/
├── src/*.ts               # Browser source modules
└── tests/frontend/*.test.ts

pi_camera_in_docker/
├── templates/             # Streaming viewer and management dashboard
└── static/
    ├── js/*.js            # Generated browser modules; rebuild from frontend/src/
    └── css/                # Stylesheets
```

### Frontend validation and interface review

Frontend unit tests use Node's built-in test runner:

```bash
make test-frontend
npm run lint
npm run type-check
```

For visible changes, review the running app at desktop and narrow viewport sizes, check keyboard interaction and loading/error states, and follow [`.github/skills/ui-review/SKILL.md`](.github/skills/ui-review/SKILL.md).

---

## Common Agent Workflows

### Adding a New Setting

1. **Define in schema** ([pi_camera_in_docker/settings_schema.py](pi_camera_in_docker/settings_schema.py)):

   ```python
   SETTINGS_SCHEMA = {
       "camera": {
           "properties": {
               "new_setting": {"type": "string", "default": "value"},
           }
       }
   }
   ```

2. **Handle in runtime config** ([pi_camera_in_docker/runtime_config.py](pi_camera_in_docker/runtime_config.py)):

   ```python
   def load_config() -> dict:
       new_setting = env_or_persisted("NEW_SETTING", schema_default="value")
       return {"camera": {"new_setting": new_setting}}
   ```

3. **Use in application** ([pi_camera_in_docker/modes/webcam.py](pi_camera_in_docker/modes/webcam.py)):

   ```python
   setting_value = app.application_settings.new_setting
   ```

4. **Write test** (tests/integration/test_settings.py):

   ```python
   def test_new_setting_persists(app_client):
       response = app_client.patch("/api/settings", json={"camera": {"new_setting": "new_value"}})
       assert response.status_code == 200
   ```

### Testing a Mode Locally

**Webcam mode (with mock camera, no hardware):**

```bash
export MIO_MOCK_CAMERA=true
export MIO_APP_MODE=webcam
export MIO_BIND_HOST=0.0.0.0
make run-mock
# Access at http://localhost:8000
```

**Management mode (with mock webcam discovery):**

```bash
export MIO_APP_MODE=management
export MIO_BIND_HOST=0.0.0.0
export MIO_PORT=8001
make run-mock
# Access at http://localhost:8001
```

### Reproducing a Bug with Logs

Enable structured logging and capture output:

```bash
export MOTION_IN_OCEAN_LOG_LEVEL=DEBUG
export MOTION_IN_OCEAN_LOG_FORMAT=json
make run-mock 2>&1 | tee debug.log
```

Logs are JSON-formatted for easy parsing by tools.

### Running CI Locally

Reproduce all CI checks before push:

```bash
make ci  # Runs lint, format check, type check, feature-flag check, and tests
make validate  # Runs make ci and the Bandit security check
```

This is equivalent to the GitHub Actions pipeline.

---

## Deployment & Release

### Manual GitHub Releases

Create releases through the [GitHub Releases UI](https://github.com/CyanAutomation/motioninocean/releases/new), using a two-component `vX.Y` tag and title (for example, `v1.0`). Keep `VERSION` and the Python project version in `pyproject.toml` at `X.Y` without the leading `v`.

After a release is published, [.github/workflows/docker-publish.yml](.github/workflows/docker-publish.yml) verifies the code and publishes container images to GHCR and Docker Hub. It does not create or edit GitHub Releases. See [docs/guides/RELEASE.md](docs/guides/RELEASE.md) for the manual steps.

### Multi-Architecture Builds

Motion In Ocean is locked to **Debian Bookworm** (stable, rigid appliance model). The Dockerfile supports multi-arch via Docker Buildx without suite overrides:

```bash
# Build for arm64 (Raspberry Pi) and amd64 (Intel/AMD)
docker buildx build --platform linux/arm64,linux/amd64 \
  -t ghcr.io/cyanautomation/motioninocean:latest .
```

**Architecture & Philosophy:** Motion In Ocean is an appliance container designed for Raspberry Pi with CSI camera hardware. It locks to Bookworm distro and hardware assumptions for reliability, fail-fast semantics, and minimal operational complexity. If you need alternative distros, fork the Dockerfile and adapt the camera package sources.

---

## PR Guidelines

### Before Submitting

1. **Run all checks locally:**

   ```bash
   make validate
   ```

2. **Commit message format:**

   ```
   [<component>] Brief description

   Longer explanation if needed.

   - Bullet point 1
   - Bullet point 2
   ```

   Examples:

   ```
   [webcam] Add JPEG quality setting
   [management] Fix SSRF bypass for private IPs
   [docs] Update deployment guide with multi-host example
   [ci] Add UI tests for management dashboard
   ```

3. **PR title format:**

   ```
   [<component>] Description
   ```

4. **Checklist:**
   - [ ] All tests pass (`make test`)
   - [ ] Code style passes (`make lint`, `make format`, `make type-check`)
   - [ ] Security passes (`make security`)
   - [ ] Frontend unit checks pass when frontend code changed (`make test-frontend`)
   - [ ] Visible UI changes reviewed at relevant viewport sizes and with keyboard input
   - [ ] Commits follow format above
   - [ ] No temporary files committed
   - [ ] Documentation updated if behavior changed

### PR Description Template

```markdown
## Summary

[1-2 sentences describing the change]

## Motivation

[Why this change is needed]

## Changes

- [Change 1]
- [Change 2]

## Testing

[How this was tested, manual steps if needed]

## Screenshots (if UI)

[Screenshots of new UI, before/after if applicable]

## Deployment Notes

[Any new env vars, database migrations, etc.]
```

### Review Expectations

- Code must pass CI (linting, types, tests, security)
- Tests required for new functionality
- Documentation updated if applicable
- At least one approving review before merge

---

## Troubleshooting

### Tests Fail Locally But Not in CI

**Possible causes:**

1. Python version mismatch (e.g., local 3.10 vs CI 3.11, 3.12)
2. Missing dev dependencies: `pip install -r requirements-dev.txt`
3. Stale cache: `make clean && make test`
4. Different Docker mount behavior on macOS/Windows

**Fixes:**

```bash
# Verify Python version (should be 3.10+)
python --version

# Reinstall ALL dependencies
pip install -r requirements.txt -r requirements-dev.txt --upgrade --force-reinstall

# Clean cache
make clean

# Run specific test with verbose output
python -m pytest tests/unit/test_feature_flags.py -vvs --tb=short
```

### ModuleNotFoundError When Running Locally

Ensure `.venv` is activated and packages installed:

```bash
source .venv/bin/activate
pip install -r requirements-dev.txt
```

### Docker Container Exits Immediately

Check logs:

```bash
docker compose logs --tail=50 motion-in-ocean
```

Common causes:

- Missing `RESOLUTION` setting: Set to `640x480` in `.env`
- Camera device not found: Use mock mode instead (`MIO_MOCK_CAMERA=true make run-mock`)
- Invalid environment variable: Check against [docs/ENVIRONMENT_VARIABLES_DOCUMENTATION_COMPLETE.md](docs/ENVIRONMENT_VARIABLES_DOCUMENTATION_COMPLETE.md)

### Camera Not Detected on Raspberry Pi

See [.github/skills/pi-camera-troubleshooting/SKILL.md](.github/skills/pi-camera-troubleshooting/SKILL.md) for detailed diagnostics.

---

## Building & Generating Documentation

Motion In Ocean uses automated documentation generation from Python docstrings and TypeScript JSDoc comments.

### Building Sphinx Documentation (Python)

Generate HTML documentation from Python docstrings using Sphinx with napoleon extension:

```bash
# Build HTML documentation
make docs-build
# Output: docs/_build/html/index.html

# Validate documentation (warnings treated as errors)
make docs-check
# Use in CI to catch broken references and incomplete docstrings

# Clean build artifacts
make docs-clean
```

### Generating JSDoc (TypeScript)

Compile the frontend and generate HTML documentation from TypeScript JSDoc comments:

```bash
# Build frontend output and JSDoc
make jsdoc
# Output: docs/_build/html/js/index.html
```

### Documentation Structure

- **Python API:** Auto-generated from Google-style docstrings in `pi_camera_in_docker/*.py`
- **Frontend API:** Authored in `frontend/src/*.ts`; browser JavaScript is generated under `pi_camera_in_docker/static/js/`
- **Guides:** Manual markdown files in `docs/guides/` (DEPLOYMENT.md, FEATURE_FLAGS.md, etc.)

### Documentation Requirements

When adding new functions/classes:

1. **Python:** Add Google-style docstring with Args, Returns, Raises sections
2. **TypeScript:** Add explicit parameter/return types and JSDoc descriptions for public APIs
3. **Build locally:** `make docs-check` to validate before pushing
4. **PR checklist:** Ensure "Documentation updated" if behavior changed

See [Code Style Guidelines](#code-style-guidelines) above for examples.

---

## See Also

- [CONTRIBUTING.md](CONTRIBUTING.md) — Human-focused contribution guidelines
- [README.md](README.md) — Quick start, project overview
- [docs/guides/DEPLOYMENT.md](docs/guides/DEPLOYMENT.md) — Deployment patterns and multi-host setup
- [docs/guides/FEATURE_FLAGS.md](docs/guides/FEATURE_FLAGS.md) — Feature flag reference
- [docs/ENVIRONMENT_VARIABLES_DOCUMENTATION_COMPLETE.md](docs/ENVIRONMENT_VARIABLES_DOCUMENTATION_COMPLETE.md) — Complete env var listing
- [Makefile](Makefile) — All available development commands
- [containers/README.md](containers/README.md) — Docker-first deployment directory patterns

Successful Fallow execution is required for a green audit job; valid findings remain advisory. Review bounded finding identities and the exact-head validated JSON artifact (seven-day retention). Report audit install, execution, base resolution, validation, and artifact failures as unverified; never treat inherited debt as a merge gate.
