# Motion in Ocean - Deployment Guide

This guide covers deploying Motion in Ocean using the **recommended directory-based approach** as well as legacy single-file patterns. Directory-based deployments are tool-compatible (e.g., with Dockhand) and provide clear isolation between deployments.

> **February 2026 Update:** Motion in Ocean now supports both directory-based deployments (recommended) and legacy compose files. See [Recommended: Directory-Based Deployment](#recommended-directory-based-deployment) first, then [Legacy: Root-Level Compose Files](#legacy-root-level-compose-files) for migration guidance.

---

## Frontend asset versioning and caching

Static asset URLs rendered by the application include a `v` query parameter. The value is the
first 16 hexadecimal characters of a SHA-256 digest computed over the relative paths and contents
of every file under `pi_camera_in_docker/static/`. This makes the value reproducible for identical
assets and changes it when an asset is added, removed, renamed, or edited.

The version is derived automatically when the application starts; release authors do not update a
separate version file. Docker image builds copy the application and design assets into the static
tree before the container starts, so every built image derives its version from the exact assets it
serves. URLs carrying the current version are served with
`Cache-Control: public, max-age=31536000, immutable`. Unversioned URLs and URLs carrying an older
version use `Cache-Control: no-cache` so legacy clients revalidate them instead of serving stale
files without contacting the application.

---

## Canonical Variables and Migration

- **Canonical app variables:** use `MIO_*` names (for example `MIO_APP_MODE`, `MIO_PORT`, `MIO_BIND_HOST`, `MIO_PERFORMANCE_PROFILE`).
- **Directory Compose publishing:** `MIO_PUBLISH_HOST` and `MIO_PUBLISH_PORT` control the host-side mapping. The app listener stays at `0.0.0.0:8000` inside the container; management publishes host port `8001` by default.
- **Docker/Compose keys:** `image`, `ports`, `environment`, `volumes`, `networks`, `depends_on` remain standard compose keys and are not app env vars.

### Deprecated compatibility variables still accepted

| Deprecated variable                   | Preferred variable            | Behavior                                                    |
| ------------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| `MIO_PI3_PROFILE`                     | `MIO_PERFORMANCE_PROFILE`     | `true` selects `pi3` only when the preferred variable is unset. |
| `MOTION_IN_OCEAN_ALLOW_PRIVATE_IPS`   | `MIO_ALLOW_PRIVATE_IPS`       | Used only when the preferred variable is unset.             |

Older names such as `APP_MODE`, `RESOLUTION`, and `MANAGEMENT_AUTH_TOKEN` are not read by the current runtime. Use the canonical `MIO_*` variables.

### Performance presets (recommended over implicit Pi 3 toggles)

Use `MIO_PERFORMANCE_PROFILE` to select a baseline runtime preset:

- `MIO_PERFORMANCE_PROFILE=default` (default behavior)
- `MIO_PERFORMANCE_PROFILE=pi3` (resource-constrained Raspberry Pi 3 tuning)

Explicit tuning variables (`MIO_FPS`, `MIO_RESOLUTION`, `MIO_TARGET_FPS`, `MIO_JPEG_QUALITY`, `MIO_MAX_STREAM_CONNECTIONS`) always override preset defaults.

`MIO_PI3_PROFILE` remains accepted temporarily for migration compatibility:

- If `MIO_PERFORMANCE_PROFILE` is unset and `MIO_PI3_PROFILE=true`, Motion In Ocean uses `pi3` and emits a deprecation warning.
- Planned removal: `MIO_PI3_PROFILE` in v4.0.

## Recommended: Directory-Based Deployment

Each deployment (webcam, management, etc.) lives in its own directory with a `docker-compose.yaml` entrypoint. This pattern is compatible with container orchestration tools and keeps webcam and management configuration separate.

**Directory Structure:**

```
~/containers/
├── motion-in-ocean-webcam/
│   ├── docker-compose.yaml          # Main config
│   ├── docker-compose.hardened.yaml # Security overlay (optional)
│   ├── docker-compose.mock.yaml     # Mock camera (optional)
│   ├── .env.example                 # Configuration template
│   └── .env                         # Local configuration
│
└── motion-in-ocean-management/
    ├── docker-compose.yaml          # Main config
    ├── .env.example                 # Configuration template
    └── .env                         # Local configuration
```

**Quick Start - Webcam Mode:**

```bash
cd ~/containers/motion-in-ocean-webcam
cp .env.example .env
docker compose up -d
```

**Quick Start - Management Mode:**

```bash
cd ~/containers/motion-in-ocean-management
cp .env.example .env
docker compose up -d
```

**Ports:**

- Webcam: Host port 8000 (override with `MIO_PUBLISH_PORT`)
- Management: Host port 8001 (override with `MIO_PUBLISH_PORT`)

**Advanced - Hardened Security:**

```bash
# From the repository checkout, detect devices and write an override into the deployment directory:
./scripts/detect-devices.sh ~/containers/motion-in-ocean-webcam
# Then, from the deployment directory, start with hardened device access:
cd ~/containers/motion-in-ocean-webcam
# Start with hardened (non-privileged) mode
docker compose -f docker-compose.yaml -f docker-compose.hardened.yaml up -d
```

**Advanced - Mock Camera (Testing):**

```bash
cd ~/containers/motion-in-ocean-webcam
# The overlay enables mock frames and removes camera device access.
docker compose -f docker-compose.yaml -f docker-compose.mock.yaml up -d
# On an AMD64 host, select the native image instead of the ARM64 default:
MIO_COMPOSE_PLATFORM=linux/amd64 docker compose -f docker-compose.yaml -f docker-compose.mock.yaml up -d
```

### Multi-Host Setup (Directory-Based)

For a distributed setup with management hub + remote webcams:

1. **On the management host:**

   ```bash
   cd ~/containers/motion-in-ocean-management
   cat > .env << EOF
   MIO_PUBLISH_HOST=0.0.0.0  # Publish the management port on all host interfaces
   MIO_MANAGEMENT_AUTH_TOKEN=secure_token
   EOF
   docker compose up -d
   ```

2. **On each webcam host:**

   ```bash
   cd ~/containers/motion-in-ocean-webcam
   cat > .env << EOF
   MIO_PUBLISH_HOST=0.0.0.0  # Publish the webcam port on all host interfaces
   MIO_WEBCAM_CONTROL_PLANE_AUTH_TOKEN=secure_token
   EOF
   docker compose up -d
   ```

3. **Access the management UI:**
   - Open `http://<management-host>:8001/` in your browser
   - Add webcam nodes via the management interface
   - Configure the matching webcam bearer token in the management node entry when webcam control-plane authentication is enabled.

### LAN Self-Registration (Discovery Announcements)

Use discovery when webcam nodes should automatically register themselves with the management node.

**Management host `.env` (required settings):**

```bash
MIO_PUBLISH_HOST=0.0.0.0
MIO_NODE_DISCOVERY_SHARED_SECRET=<strong-random-token>
# Required only when webcam nodes announce private/LAN IPs (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
MIO_ALLOW_PRIVATE_IPS=true
```

**Webcam host `.env` (required settings):**

```bash
MIO_PUBLISH_HOST=0.0.0.0
MIO_DISCOVERY_ENABLED=true
MIO_DISCOVERY_MANAGEMENT_URL=http://<management-host>:8001
MIO_DISCOVERY_TOKEN=<same-token-as-MIO_NODE_DISCOVERY_SHARED_SECRET>
MIO_DISCOVERY_INTERVAL_SECONDS=30
# Optional explicit id:
# MIO_DISCOVERY_WEBCAM_ID=node-kitchen-cam
```

**Security implications:**

- Keep `MIO_ALLOW_PRIVATE_IPS=false` unless you explicitly need private-IP announcements.
- Enabling `MIO_ALLOW_PRIVATE_IPS=true` relaxes SSRF safeguards for private ranges; use it only on trusted internal networks.
- Always set a strong matching `MIO_NODE_DISCOVERY_SHARED_SECRET` and `MIO_DISCOVERY_TOKEN`; unauthenticated discovery announcements are rejected.
- This private-IP allowance applies to discovery registration policy only; do not use it as a substitute for perimeter firewall controls.
- Discovery announcements with unresolvable `base_url` hosts are rejected with `DISCOVERY_HOST_RESOLUTION_FAILED`, even when `MIO_ALLOW_PRIVATE_IPS=true`.

### Authentication Boundaries and Headers

The sequence below documents the three token paths used by browser users, discovery announcements, and management-to-node probes.

```mermaid
sequenceDiagram
    autonumber
    actor Browser as Browser operator
    participant Mgmt as Management API
    participant Webcam as Webcam node
    participant Discovery as Discovery announcer

    rect rgb(232, 245, 255)
        Note over Browser,Mgmt: Path 1 — Browser accesses protected management routes
        Browser->>Mgmt: GET /api/nodes\nAuthorization: Bearer <management token>
        alt Valid MIO_MANAGEMENT_AUTH_TOKEN
            Mgmt-->>Browser: 200 OK
        else Missing/invalid token
            Mgmt-->>Browser: 401 Unauthorized
        end
    end

    rect rgb(233, 252, 240)
        Note over Discovery,Mgmt: Path 2 — Webcam discovery announcement
        Discovery->>Mgmt: POST /api/discovery/announce\nX-Discovery-Token: <MIO_DISCOVERY_TOKEN>
        alt Token matches MIO_NODE_DISCOVERY_SHARED_SECRET and node URL is allowed
            Mgmt-->>Discovery: 200 OK (node registered/updated)
        else Invalid shared secret
            Mgmt-->>Discovery: 401 NODE_UNAUTHORIZED
        else Private IP announced while private IPs disabled
            Mgmt-->>Discovery: 403 DISCOVERY_PRIVATE_IP_BLOCKED
        else base_url host cannot be resolved
            Mgmt-->>Discovery: 400 DISCOVERY_HOST_RESOLUTION_FAILED
        end
    end

    rect rgb(255, 244, 232)
        Note over Mgmt,Webcam: Path 3 — Management probes/actions against webcam node
        Mgmt->>Webcam: GET /api/status\nAuthorization: Bearer <node.auth token>
        alt Valid node.auth token and URL passes SSRF policy
            Webcam-->>Mgmt: 200 OK (status)
            Mgmt->>Webcam: POST /api/actions/*\nAuthorization: Bearer <node.auth token>
            Webcam-->>Mgmt: 200 OK / 202 Accepted
        else Node rejects token
            Webcam-->>Mgmt: 401 NODE_UNAUTHORIZED
        else Outbound URL blocked by SSRF guard
            Mgmt-->>Mgmt: Abort request with SSRF_BLOCKED
        end
    end
```

**Legend (env var to auth path):**

- `MIO_MANAGEMENT_AUTH_TOKEN`: bearer token expected on browser -> management protected routes.
- `MIO_NODE_DISCOVERY_SHARED_SECRET`: management-side shared secret used to validate discovery announcements.
- `MIO_DISCOVERY_TOKEN`: webcam/discovery-side secret sent to `/api/discovery/announce`; must match `MIO_NODE_DISCOVERY_SHARED_SECRET`.
- `node.auth.token` (node config): bearer token management sends to webcam endpoints like `/api/status` and `/api/actions/*`.

---

## Legacy: Root-Level Compose Files

⚠️ **DEPRECATED** - The following section documents legacy deployment patterns using custom-named compose files. These are kept for backward compatibility but will be removed in a future release. **New deployments should use the directory-based approach above.**

### Quick Reference: Compose Files

Motion in Ocean provides legacy compose files for different deployment patterns:

| File                               | Mode              | Use Case                          | Command                                                                           |
| ---------------------------------- | ----------------- | --------------------------------- | --------------------------------------------------------------------------------- |
| `docker-compose.webcam.yaml`       | Webcam            | Single camera streaming           | `docker compose -f docker-compose.webcam.yaml up`                                 |
| `docker-compose.management.yaml`   | Management        | Multi-camera hub                  | `docker compose -f docker-compose.management.yaml up`                             |
| `docker-compose.hardened.yaml`     | Webcam (hardened) | Production with explicit devices  | `docker compose -f docker-compose.webcam.yaml -f docker-compose.hardened.yaml up` |
| `docker-compose.docker-proxy.yaml` | Optional overlay  | Fine-grained Docker socket access | Add to any compose stack                                                          |

### Minimal .env

All deployments use the same minimal `.env`:

```bash
MIO_IMAGE_TAG=latest
MIO_PORT=8000
TZ=Europe/London
MIO_APP_MODE=webcam        # or 'management'
MIO_MANAGEMENT_AUTH_TOKEN=              # Leave empty for LAN-only
```

---

## Multi-Host Architecture

Motion in Ocean supports a hub-and-spoke architecture where:

- **Management Host**: Runs management mode; provides control plane and web UI
- **Webcam Hosts**: Run webcam mode; stream video and implement the management aggregation contract at `/api/status`
- **Communication**: Management mode probes `/api/status` and aggregates node status via HTTP

**Architecture Diagram:**

```mermaid
graph TD
    Browser["🌐 Browser / Client"]
    Management["Management Host<br/>(192.168.1.100:8000)<br/>Management Mode"]
    WebcamOne["Webcam Host 1<br/>(192.168.1.101:8000)<br/>Webcam Mode"]
    WebcamTwo["Webcam Host 2<br/>(192.168.1.102:8000)<br/>Webcam Mode"]
    FileRegistry["FileNodeRegistry<br/>(Persistent JSON)"]

    Browser -->|Web UI & API| Management
    Management -->|Management aggregation contract:<br/>GET /api/status| WebcamOne
    Management -->|Management aggregation contract:<br/>GET /api/status| WebcamTwo
    Management -.->|Operator diagnostics only:<br/>GET /health for liveness,<br/>GET /ready when available,<br/>GET /metrics when available| WebcamOne
    Management -.->|Operator diagnostics only:<br/>GET /health for liveness,<br/>GET /ready when available,<br/>GET /metrics when available| WebcamTwo
    Management -->|CRUD /api/nodes| FileRegistry
    WebcamOne -.->|Stream /stream.mjpg| Browser
    WebcamTwo -.->|Stream /stream.mjpg| Browser

    style Management fill:#4A90E2,stroke:#333,stroke-width:2px,color:#fff
    style WebcamOne fill:#7ED321,stroke:#333,stroke-width:2px,color:#fff
    style WebcamTwo fill:#7ED321,stroke:#333,stroke-width:2px,color:#fff
    style FileRegistry fill:#F5A623,stroke:#333,stroke-width:2px,color:#fff
```

HTTP-based access is the recommended approach for most deployments:

- ✅ Simple setup, no special configuration needed beyond binding to network interface
- ✅ Works across any network (local, VPN, etc.)
- ✅ Full support for management operations using the `/api/status` aggregation contract
- ✅ Built-in SSRF protections

### Prerequisites

- Management host and webcam hosts on same local network or accessible via routing
- No firewall rules blocking port 8000 (or custom port) between hosts
- Network connectivity confirmed (`ping` between hosts)

### Step 1: Deploy Webcam Mode on Camera Hosts

On **each webcam host**, create `.env` with your configuration and run the webcam compose file:

```bash
# On webcam host:
# Copy .env.example to .env and customize:
cp .env.example .env

# In .env, set:
MIO_APP_MODE=webcam
MIO_PORT=8000
# Optional camera settings:
# MIO_RESOLUTION=1280x720
# MIO_FPS=30
# MIO_JPEG_QUALITY=80

# Start in webcam mode
docker compose -f docker-compose.webcam.yaml up -d
docker logs -f --timestamps motion-in-ocean
```

> **Note:** By default, webcam mode binds to `127.0.0.1` (localhost only). For multi-host access, edit the compose file to expose the port to your network. See [Recommendations for Local Network Deployment](#recommendations-for-local-network-deployment) below.

### Step 2: Verify Webcam Host Connectivity

From the management host, test the node API contract endpoint (management uses this endpoint for health/status decisions):

```bash
# Required management probe endpoint (replace 192.168.1.101 with actual IP)
curl -X GET http://192.168.1.101:8000/api/status

# Expected response includes at least:
# {"status": "ok"|"degraded", "stream_available": <bool>, ...}
```

Optional supplemental endpoints:

```bash
# Liveness-only endpoint
curl -X GET http://192.168.1.101:8000/health

# Optional readiness endpoint
curl -X GET http://192.168.1.101:8000/ready

# Optional metrics endpoint
curl -X GET http://192.168.1.101:8000/metrics
```

### Step 3: Deploy Management Mode on Hub Host

On the **management host**, run the management compose file:

```bash
# On management host:
cp .env.example .env

# In .env, set:
MIO_APP_MODE=management
MIO_PORT=8000

# Optionally enable authentication for production (after you've added nodes):
# MIO_MANAGEMENT_AUTH_TOKEN=openssl_rand_hex_32_output_here

# Start in management mode
docker compose -f docker-compose.management.yaml up -d
```

**Persistent Storage:**

The management compose file automatically creates a named volume (`motion-in-ocean-data`) at `/data/node-registry.json` for persistent node registry storage. No additional setup is needed.

### Step 4: Add Nodes via Management UI

1. Open browser to `http://<management-host-ip>:8001/management`
   - Example: `http://192.168.1.100:8001/management`

2. Navigate to "Nodes" or "Add Node" section

3. Create a new node with these details:

   ```json
   {
     "name": "Camera 1",
     "base_url": "http://192.168.1.101:8000",
     "transport": "http",
     "auth": {
       "type": "bearer",
       "token": "<webcam_node_api_token>"
     },
     "labels": {
       "location": "living-room",
       "device": "pi3"
     }
   }
   ```

   Or via API:

   ```bash
   curl -X POST http://192.168.1.100:8001/api/nodes \
     -H "Content-Type: application/json" \
     -d '{
       "name": "Camera 1",
       "base_url": "http://192.168.1.101:8000",
       "transport": "http",
       "auth": {"type": "bearer", "token": "<webcam_node_api_token>"},
       "labels": {"location": "living-room"}
     }'
   ```

### Hawser-Style Token Handshake

For each remote webcam node:

1. Set a token on the webcam host `.env`:

```bash
MIO_MANAGEMENT_AUTH_TOKEN=replace-with-strong-random-token
```

1. Restart webcam profile to apply the token.
2. In management UI, set node `auth.type` to `bearer` and set `auth.token` to the same value.

When `MIO_MANAGEMENT_AUTH_TOKEN` is set in webcam mode, these endpoints require bearer auth:

- `/api/status` (required for management-mode node health contract)
- `/health` (liveness-only)
- `/ready` (optional readiness)
- `/metrics` (optional metrics)
- `/api/actions/*`

Verify with authenticated requests:

```bash
curl -H "Authorization: Bearer <webcam_node_token>" http://192.168.1.101:8000/api/status
curl -H "Authorization: Bearer <webcam_node_token>" http://192.168.1.101:8000/health
```

Management-mode node health uses the `/api/status` contract exclusively. `GET /health`, `GET /ready`, and `GET /metrics` are not used for management health classification.

If management shows `NODE_UNAUTHORIZED`, check that the node auth token in management exactly matches the remote webcam host token.

### API Test Mode for Deterministic Management Validation

Use API test mode on webcam nodes to force deterministic `/api/status` scenarios for management UI/API validation.

#### Required/Optional Environment Variables

```bash
# webcam node
API_TEST_MODE_ENABLED=true                  # enable deterministic status mode at startup
API_TEST_CYCLE_INTERVAL_SECONDS=5           # seconds per automatic transition (must be > 0)
MIO_MANAGEMENT_AUTH_TOKEN=<shared_webcam_token> # required when management probes are protected
```

#### Scenario Sequence and Action Endpoints

Default scenario sequence used by `/api/status` while API test mode is enabled:

1. `ok` (`stream_available=true`, `camera_active=true`, `fps=24.0`)
2. `degraded` (`stream_available=false`, `camera_active=true`, `fps=0.0`)
3. `degraded` (`stream_available=false`, `camera_active=false`, `fps=0.0`)

Node action endpoint (called directly or via management passthrough):

- `POST /api/actions/api-test-start`
  - body: `{ "interval_seconds": <positive number>, "scenario_order": [0,1,2] }` (both optional)
  - effect: enables mode and starts automatic interval transitions.
- `POST /api/actions/api-test-stop`
  - body: `{}`
  - effect: keeps mode enabled, pauses automatic transitions.
- `POST /api/actions/api-test-step`
  - body: `{}`
  - effect: advances one state and pauses automatic transitions.
- `POST /api/actions/api-test-reset`
  - body: `{}`
  - effect: resets to scenario index `0` and pauses automatic transitions.

Management passthrough endpoint for any node action:

- `POST /api/nodes/{id}/actions/{action}`
  - forwards request body to webcam node `POST /api/actions/{action}`
  - returns `{ node_id, action, status_code, response }`.

#### Sample Management-Node Validation Procedure

1. Start deterministic mode on a webcam node from management host:

```bash
curl -X POST http://<management-host>:8001/api/nodes/<node_id>/actions/api-test-start \
  -H "Authorization: Bearer <management_token>" \
  -H "Content-Type: application/json" \
  -d '{"interval_seconds": 3, "scenario_order": [0,1,2]}'
```

1. Poll the node status through management and verify `api_test.state_index` advances over time:

```bash
curl -H "Authorization: Bearer <management_token>" \
  http://<management-host>:8001/api/nodes/<node_id>/status
```

1. Force a manual state advance:

```bash
curl -X POST http://<management-host>:8001/api/nodes/<node_id>/actions/api-test-step \
  -H "Authorization: Bearer <management_token>" \
  -H "Content-Type: application/json" \
  -d '{}'
```

1. Pause and reset after validation:

```bash
curl -X POST http://<management-host>:8001/api/nodes/<node_id>/actions/api-test-stop \
  -H "Authorization: Bearer <management_token>" \
  -H "Content-Type: application/json" \
  -d '{}'

curl -X POST http://<management-host>:8001/api/nodes/<node_id>/actions/api-test-reset \
  -H "Authorization: Bearer <management_token>" \
  -H "Content-Type: application/json" \
  -d '{}'
```

#### Operator Checklist (UI/API)

- [ ] Management UI/API shows `ok` state (`stream available`, camera active).
- [ ] Management UI/API shows degraded state with camera still active.
- [ ] Management UI/API shows degraded state with camera inactive.
- [ ] Manual `api-test-step` updates state immediately.
- [ ] `api-test-stop` freezes current state (`next_transition_seconds = null`).
- [ ] `api-test-reset` returns state index to `0`.
- [ ] Protected action routes reject missing/invalid bearer tokens.

### Node Auth Migration (Breaking Change)

Management mode now supports only:

- `{"type": "none"}`
- `{"type": "bearer", "token": "<api_token>"}`

Deprecated auth payloads (`auth.type=basic` and `auth.username`/`auth.password`/`auth.encoded`) are rejected unless they can be safely converted to bearer token format.

Run one-off migration before upgrade if your registry still contains legacy auth fields:

```bash
python scripts/migrate_node_registry_auth.py --path "$MIO_NODE_REGISTRY_PATH" --dry-run
python scripts/migrate_node_registry_auth.py --path "$MIO_NODE_REGISTRY_PATH"
```

If migration reports an error, replace each legacy node auth object with a bearer API token manually, then re-run the script.

### Step 5: Verify Node Status

Check if management can reach the node:

```bash
curl -X GET http://192.168.1.100:8001/api/nodes/<node_id>/status

# Expected response includes: "stream_available": true/false, "status": "ok"/"error"
```

Or access management overview:

```bash
curl -X GET http://192.168.1.100:8001/api/management/overview

# Shows summary of all nodes and stream availability
```

---

## Scenario 2: Docker Socket Proxy (Advanced)

Docker Socket Proxy enables management mode to communicate with remote Docker hosts via the Docker API. This is useful in Docker-native environments where you want direct API access.

⚠️ **Advanced feature**: Only use if you need Docker API access; HTTP transport is simpler for most use cases.

### Prerequisites

- Docker running on both management and webcam hosts
- Both hosts accessible via Docker socket proxy
- Bearer token configured (if using auth)

### Step 1: Enable docker-socket-proxy on Webcam Host

On **each webcam host**, enable docker-socket-proxy:

```bash
# .env on webcam host
MIO_APP_MODE=webcam
ENABLE_DOCKER_SOCKET_PROXY=true
MIO_DOCKER_PROXY_PORT=2375
MIO_BIND_HOST=0.0.0.0
```

Then:

```bash
# Start service in webcam mode and docker-socket-proxy service
docker-compose --profile docker-socket-proxy up -d
```

### Step 2: Verify docker-socket-proxy Access

From management host, test docker-socket-proxy connectivity:

```bash
# Replace 192.168.1.101 with actual webcam host IP
curl -X GET http://192.168.1.101:2375/version

# Expected response: {"Version": "...", "Os": "...", ...}
```

### Step 3: Configure Management Host

On **management host**, enable docker socket mounting (required for docker transport):

Uncomment the docker socket volume in `docker-compose.override.yaml`:

```yaml
services:
  motion-in-ocean-management:
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
```

Then start management mode:

```bash
# .env on management host
MIO_APP_MODE=management
MIO_BIND_HOST=0.0.0.0

docker-compose up -d
```

### Step 4: Add Docker-Based Node

Create a node with docker transport type:

```bash
curl -X POST http://192.168.1.100:8001/api/nodes \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin_token>" \
  -d '{
    "name": "Docker Node 1",
    "base_url": "docker://192.168.1.101:2375",
    "transport": "docker",
    "auth": {"type": "none"},
    "labels": {"environment": "docker-swarm"}
  }'
```

### Step 5: Status Limitations (Docker Transport)

⚠️ **Note**: Docker transport nodes currently return `TRANSPORT_UNSUPPORTED` for status endpoints. This is a planned feature. Use HTTP transport for production status checks.

---

## Troubleshooting

### Canonical Docker Build Args for Camera Compatibility

Use this canonical build-arg pair when building images manually:

```bash
docker build \
  --build-arg DEBIAN_SUITE=trixie \
  --build-arg RPI_SUITE=bookworm \
  -t motion-in-ocean:local .
```

If camera packages are unavailable in your selected Raspberry Pi suite, use `RPI_SUITE=bookworm`.

If you intentionally build with a different Raspberry Pi suite and retain fallback behavior, set:

```bash
--build-arg ALLOW_BOOKWORM_FALLBACK=true
```

This retries camera package installation against Bookworm when the primary `RPI_SUITE` fails.

### Nodes Not Connecting

**Symptom**: Management UI shows node as "unavailable" or error when fetching status

**Diagnosis**:

1. Verify network connectivity:

   ```bash
   # From management host to webcam host
   ping 192.168.1.101
   ```

2. Verify port is open:

   ```bash
   # Test port 8000 on webcam host from management host
   nc -zv 192.168.1.101 8000
   # or with curl
   curl -v http://192.168.1.101:8000/api/status
   ```

3. Check firewall rules:

   ```bash
   # On webcam host
   sudo ufw status  # Ubuntu/Debian
   sudo firewall-cmd --list-ports  # RedHat/CentOS
   ```

4. Verify MIO_BIND_HOST is set to 0.0.0.0 or correct interface

**Solution**:

```bash
# On webcam host, ensure port is not localhost-only
export MIO_BIND_HOST=0.0.0.0
docker-compose restart motion-in-ocean
```

### Management Cannot Reach Webcam (Connection Refused)

**Symptom**:

```
curl: (7) Failed to connect to 192.168.1.101 port 8000: Connection refused
```

**Diagnosis**:

1. Verify container is running:

   ```bash
   # On webcam host
   docker ps | grep motion-in-ocean
   ```

2. Check container logs:

   ```bash
   docker logs motion-in-ocean
   ```

3. Verify port binding:

   ```bash
   docker port motion-in-ocean
   # Should show: 8000/tcp -> 0.0.0.0:8000 (or specific interface)
   ```

**Solution**:

- Ensure `MIO_BIND_HOST` is set to 0.0.0.0, not 127.0.0.1
- Restart container: `docker-compose restart motion-in-ocean`

### Health/Ready Endpoint Returns 503

**Symptom**:

```
curl http://192.168.1.101:8000/ready
{"status": "not_ready"}  # or an error response
```

**Diagnosis**:

1. Camera may not be initialized or streaming yet
2. Camera device not found or misconfigured
3. Run `./detect-devices.sh` to verify device availability

**Solution**:

- Wait 30-60 seconds for camera initialization
- Check `docker logs motion-in-ocean` for device errors
- Default behavior is graceful startup (service remains up in degraded mode) when camera init fails.
- Set `MIO_FAIL_ON_CAMERA_INIT_ERROR=true` if you want startup to fail fast on camera initialization errors.
- See the [Pi camera troubleshooting skill](https://github.com/CyanAutomation/motioninocean/blob/main/.github/skills/pi-camera-troubleshooting/SKILL.md) for detailed camera diagnostics

### Camera Enumerates as Zero Devices

**Symptom**:

```
RuntimeError: No cameras detected. Check device mappings and camera hardware.
```

**Cause**:

The container's libcamera stack does not match the Raspberry Pi OS Bookworm
pipeline/IPA build on the host. This usually manifests as missing or incompatible
IPA modules and pipeline handlers, resulting in libcamera returning zero cameras
without a hard failure.

**Diagnosis**:

1. Validate libcamera binary and version:

   ```bash
   libcamera-hello --version
   ```

2. Verify Raspberry Pi pipeline/IPA directories exist:

   ```bash
   ls -la /usr/share/libcamera/pipeline/rpi/vc4
   ls -la /usr/share/libcamera/ipa/rpi/vc4
   ```

3. Enable libcamera debug logs to confirm pipeline handler loading:

   ```bash
   LIBCAMERA_LOG_LEVELS=*:DEBUG libcamera-hello
   ```

**Solution**:

- Ensure the container installs Raspberry Pi OS Bookworm libcamera packages
  from the Raspberry Pi repository and does not mount host `/usr/lib` or
  `/usr/share/libcamera` paths.
- Rebuild with a clean cache and restart:

  ```bash
  docker compose build --no-cache
  docker compose up -d
  ```

### Docker Socket Proxy Permission Denied

**Symptom**:

```
curl: (7) Failed to connect to 192.168.1.101 port 2375: Permission denied
```

**Diagnosis**:

1. Verify docker-socket-proxy container is running:

   ```bash
   docker ps | grep docker-socket-proxy
   ```

2. Check docker socket permissions on host:

   ```bash
   ls -l /var/run/docker.sock
   # Should be readable by docker group
   ```

3. Verify port binding:

   ```bash
   docker port docker-socket-proxy
   ```

**Solution**:

```bash
# Re-enable docker-socket-proxy with correct permissions
export ENABLE_DOCKER_SOCKET_PROXY=true
docker-compose --profile docker-socket-proxy up -d docker-socket-proxy
```

### Node Registry File Not Found

**Symptom**:

```
ERROR: Node registry file not found at /data/node-registry.json
```

**Diagnosis**:

1. Verify volume is mounted:

   ```bash
   docker inspect motion-in-ocean-management | grep Mounts -A 10
   ```

2. Check data directory permissions:

   ```bash
   ls -ld /data  # On host
   ```

**Solution**:

```bash
# Ensure /data directory exists and has correct permissions
mkdir -p /data
chmod 755 /data
docker-compose restart motion-in-ocean
```

---

## Security Considerations

### Default Security Posture

Motion in Ocean uses **security-first defaults**:

1. **Localhost Publishing**: Directory Compose deployments publish on `127.0.0.1` by default
   - Prevents accidental exposure to network
   - Set `MIO_PUBLISH_HOST=0.0.0.0` to publish to the LAN; legacy root-level Compose files use `MIO_BIND_HOST` for their host mapping

2. **SSRF Protection**: Management mode blocks requests to:
   - Localhost and loopback addresses
   - Private/RFC1918 address ranges
   - Link-local addresses
   - Reserved address ranges
   - Metadata services (e.g., AWS, GCP metadata endpoints)

3. **No Authentication by Default**: On trusted local networks, authentication is optional
   - Enable `MANAGEMENT_AUTH_REQUIRED=true` for multi-tenant scenarios

### Recommendations for Local Network Deployment

1. **Firewall Configuration**:
   - Restrict port access to trusted hosts/subnets
   - Example (UFW):

     ```bash
     sudo ufw allow from 192.168.1.0/24 to any port 8000
     sudo ufw allow from 192.168.1.0/24 to any port 8001
     sudo ufw allow from 192.168.1.0/24 to any port 2375
     ```

2. **Network Segmentation**:
   - Keep management and webcam hosts on same VLAN
   - Isolate from guest/untrusted networks

3. **Authentication for Production**:
   - Enable bearer token authentication:

     ```bash
     MANAGEMENT_AUTH_REQUIRED=true
     MIO_MANAGEMENT_AUTH_TOKEN="$(openssl rand -hex 32)"
     ```

   - Include tokens in node registry for HTTP transport nodes
   - All authenticated requests have full access to node CRUD and Docker transport

4. **Docker Socket Proxy Hardening**:
   - Only enable on trusted hosts
   - Use UFW or similar to restrict proxy port access
   - Consider running docker-socket-proxy in separate network namespace

### DO NOT

- ❌ Expose management/webcam ports to the internet without strong authentication
- ❌ Use docker transport on untrusted networks
- ❌ Store credentials in plaintext in docker-compose.yaml (use .env with gitignore)
- ❌ Run with `--privileged` flag unless absolutely necessary

---

## See Also

- [README.md](https://github.com/CyanAutomation/motioninocean/blob/main/README.md) - Quick start guide
- [README.md#multi-host-deployment](https://github.com/CyanAutomation/motioninocean/blob/main/README.md#multi-host-deployment) - Quick reference
- [SECURITY.md](https://github.com/CyanAutomation/motioninocean/blob/main/SECURITY.md) - Security policy and reporting
- [CONTRIBUTING.md](https://github.com/CyanAutomation/motioninocean/blob/main/CONTRIBUTING.md) - Development and testing
- [Pi camera troubleshooting skill](https://github.com/CyanAutomation/motioninocean/blob/main/.github/skills/pi-camera-troubleshooting/SKILL.md) - Camera diagnostics
