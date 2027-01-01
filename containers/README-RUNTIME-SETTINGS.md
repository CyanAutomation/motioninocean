# Runtime Configuration Management

## Overview

Motion In Ocean supports **runtime configuration management** through the web UI 🎛️. Most editable settings apply without restarting the container; resolution, FPS, and log format changes are saved and require an app restart. See the [runtime environment variable reference](../docs/ENVIRONMENT_VARIABLES_DOCUMENTATION_COMPLETE.md) for the exact environment names the application supports.

## Canonical App Vars vs Docker/Compose Keys

- **Canonical app env vars:** `MIO_*` names for application behavior.
- **Docker/Compose keys:** `image`, `ports`, `environment`, `volumes`, `networks`, and related compose schema keys are not env vars.

### Deprecated compatibility variables still accepted

| Deprecated variable                  | Preferred variable          |
| ------------------------------------ | --------------------------- |
| `MIO_PI3_PROFILE`                    | `MIO_PERFORMANCE_PROFILE`   |
| `MOTION_IN_OCEAN_ALLOW_PRIVATE_IPS`  | `MIO_ALLOW_PRIVATE_IPS`     |

Other historical names such as `APP_MODE` and `RESOLUTION` are not read by the current runtime.

## How It Works

1. **Environment Variables as Explicit Overrides**
   - Environment variables are read at container startup
   - Explicit environment values take precedence over persisted settings

2. **Persisted UI Settings**
   - Changes made via the web UI Settings panel are persisted to `MIO_APPLICATION_SETTINGS_PATH`
     (default: `/data/application-settings.json`)
   - Persisted values apply when their environment variables are not explicitly set
   - Persisted settings survive container restarts
   - Schema defaults apply when neither an environment value nor a persisted value is set

3. **Change Propagation**
   - **Immediate**: JPEG quality, stream limits, log level, log identifiers, and discovery settings
   - **Restart Required**: Resolution, FPS, and log format

## Settings Categories

### Camera Configuration

Settings that affect video capture and streaming:

- `MIO_RESOLUTION` - Video resolution (restart required)
- `MIO_FPS` - Frames per second (restart required)
- `MIO_JPEG_QUALITY` - Compression quality (1-100)
- `MIO_MAX_STREAM_CONNECTIONS` - Concurrent connections limit
- `MIO_MAX_FRAME_AGE_SECONDS` - Maximum acceptable age of the latest captured frame for
  readiness and health checks. The persisted JSON property remains `max_frame_age_seconds`.

**UI Location**: Settings tab → Camera Configuration

### Logging Configuration

Settings that control logging behavior:

- `MIO_LOG_LEVEL` - Verbosity (DEBUG, INFO, WARNING, ERROR, CRITICAL)
- `MIO_LOG_FORMAT` - Output format (text or json; restart required)
- `MIO_LOG_INCLUDE_IDENTIFIERS` - Include process/thread IDs

**UI Location**: Settings tab → Logging Configuration

### Node Discovery

Settings for registering with a management node:

- `MIO_DISCOVERY_ENABLED` - Enable/disable discovery
- `MIO_DISCOVERY_MANAGEMENT_URL` - Management node URL
- `MIO_DISCOVERY_TOKEN` - Authentication token
- `MIO_DISCOVERY_INTERVAL_SECONDS` - Announcement frequency

**UI Location**: Settings tab → Node Discovery

### Feature Flags

`MIO_MOCK_CAMERA` is the active runtime feature flag. It is read at startup and is not editable in the settings panel. For hardware-free testing, use the webcam Compose mock overlay.

## Which Settings are NOT Runtime-Editable?

These environment variables are **system configuration** and require container restart to change:

### Deployment & Infrastructure

- `MIO_IMAGE_TAG` - Docker image version (Compose interpolation variable)
- `MIO_PORT` - App listener port; directory Compose deployments pin it to `8000`
- `MIO_BIND_HOST` - App listener address; directory Compose deployments pin it to `0.0.0.0`
- `MIO_PUBLISH_HOST`, `MIO_PUBLISH_PORT` - Host-side published address and port in directory Compose deployments
- `TZ` - Timezone
- `MIO_BASE_URL` - Public URL (if using discovery with remote management)

### Security & Authentication

- `MIO_MANAGEMENT_AUTH_TOKEN` - API authentication token (management mode)
- `MIO_NODE_DISCOVERY_SHARED_SECRET` - Discovery authentication (management mode)

### Hardware & Mode Configuration

- `MIO_APP_MODE` - Application mode (webcam or management)
- `MIO_MOCK_CAMERA` - Enable synthetic camera at startup
- `MIO_OCTOPRINT_COMPATIBILITY` - **Deprecated/ignored** (OctoPrint compatibility is built in; remove this variable)
- `MIO_PERFORMANCE_PROFILE` - Performance profile (`default` or `pi3`)

### Advanced Configuration

- `MIO_NODE_REGISTRY_PATH` - Store path for node registry
- `MIO_APPLICATION_SETTINGS_PATH` - Store path for runtime settings JSON/lock files
- `MIO_LIMITER_STORAGE_URI` - Rate limiter backend. `memory://` is built in;
  external storage requires `INSTALL_EXTERNAL_LIMITER=true` at image build time.
- `MIO_DOCKER_PROXY_PORT` - Docker connectivity settings

## Accessing Runtime Settings

### Via Web UI

1. Open the motion-in-ocean web interface
2. Click the **🎛️ Settings** tab
3. Modify values in the appropriate category
4. Click **Save** to persist changes

### Via API

**Get all settings:**

```bash
curl http://localhost:8000/api/v1/settings
```

**Update settings:**

```bash
curl -X PATCH http://localhost:8000/api/v1/settings \
  -H "Content-Type: application/json" \
  -d '{
    "camera": {
      "fps": 60,
      "jpeg_quality": 80
    },
    "logging": {
      "log_level": "DEBUG"
    }
  }'
```

**Get schema:**

```bash
curl http://localhost:8000/api/v1/settings/schema
```

**Reset to defaults:**

```bash
curl -X POST http://localhost:8000/api/v1/settings/reset
```

**View what's been overridden:**

```bash
curl http://localhost:8000/api/v1/settings/changes
```

## Persistence & Recovery

### Settings Storage

- Runtime settings are stored in `MIO_APPLICATION_SETTINGS_PATH` (default: `/data/application-settings.json`)
- This file must be mounted as a volume for persistence across restarts
- File has atomic writes and file locking for safe concurrent access

### Default Recovery

To restore all settings to environment-variable defaults:

1. Via UI: Settings tab → **Reset to Defaults** button
2. Via API: `POST /api/v1/settings/reset`
3. Via filesystem: Delete the file pointed to by `MIO_APPLICATION_SETTINGS_PATH` and restart the container

### Volume Configuration

Ensure your docker-compose or container configuration includes:

```yaml
volumes:
  - data:/data # Persists application-settings.json
```

### Restricted Deployments (Read-Only /data)

If `/data` is read-only in your environment, set a writable alternate path:

```yaml
services:
  motion-in-ocean:
    environment:
      MIO_APPLICATION_SETTINGS_PATH: /tmp/motion-in-ocean/application-settings.json
    tmpfs:
      - /tmp
```

This keeps runtime settings and lock files writable even when `/data` cannot be written.

### Ownership & Permissions at Startup

- The container entrypoint checks whether `/data` is writable during startup and logs the effective UID used for that check.
- When the container starts as `root` (default image behavior), it attempts `chown -R 10001:10001 /data` before launching the Python app as the `app` user (`uid=10001`).
- If you override the container to run as non-root only (for example, `user: "10001:10001"`), pre-create and chown the host volume path first:

```bash
mkdir -p ./motion-in-ocean-data
sudo chown -R 10001:10001 ./motion-in-ocean-data
```

## Reference: .env Annotations

The `.env.example` files call out settings that can be managed in the UI. Changes to resolution, FPS, and log format require an app restart; the other schema settings apply while running.

Example:

```dotenv
# Camera FPS (Frames Per Second)
# Default: 30
# [UI MANAGEABLE] Runtime-editable via Settings tab
MIO_FPS=30
```

## Best Practices

1. **Use Compose Defaults for Infrastructure**
   - Directory Compose fixes the container listener at `0.0.0.0:8000`
   - Use `MIO_PUBLISH_HOST` and `MIO_PUBLISH_PORT` only to change host-side publishing

2. **Use UI Settings for Tuning**
   - Adjust `FPS`, `JPEG_QUALITY`, `LOG_LEVEL` via UI
   - Most changes apply immediately; resolution, FPS, and log format require an app restart

3. **Document Your Overrides**
   - Note important settings overrides on a wiki or deployment doc
   - Check `/api/v1/settings/changes` to see current overrides

4. **Monitor During Tuning**
   - After changing performance settings (`FPS`, quality, connections)
   - Watch system resources and logs for impact
   - Revert if performance degrades

## Troubleshooting

### Settings don't persist

- Check that `/data/` volume is writable
- Check file permissions on the path configured by `MIO_APPLICATION_SETTINGS_PATH`
- View logs for validation errors

### Settings revert after restart

- The `/data` volume may not be properly mounted
- Verify volume configuration in docker-compose
- Check that volume path exists on host

### Environment values override persisted UI settings

- This is expected: explicit environment values have the highest precedence
- Remove the environment variable if the persisted UI value should take effect
- Use `/api/v1/settings/changes` to see what's been overridden
- Use `/api/v1/settings/reset` to return to environment defaults

---

**Last Updated**: 2026-02-15  
**Version**: Motion In Ocean v1.0+
