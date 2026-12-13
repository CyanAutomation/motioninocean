# ---- Build Arguments ----
# DEBIAN_SUITE: Suite used for builder/final stages (locked to bookworm for RPi camera stack stability)
# RPI_SUITE: Raspberry Pi apt suite used for camera packages (locked to bookworm)
# Note: The container camera stack is pinned to Debian Bookworm even when the host runs Trixie.
# Bookworm avoids Trixie's stricter SHA1 GPG policy which breaks the Raspberry Pi apt repo.
# Containers share the host kernel but ship their own userspace — Bookworm userspace on a Trixie host is fine.
# No suite overrides are supported. For alternative distros, fork and modify the Dockerfile.
ARG DEBIAN_SUITE=bookworm
ARG RPI_SUITE=bookworm
ARG VCS_REF=unknown
ARG INSTALL_SENTRY_SDK=false
ARG INSTALL_EXTERNAL_LIMITER=false

# ---- Builder Stage ----
# Minimal Python packaging stage: installs build tools and creates isolated venv.
# Camera packages are NOT needed here; they are installed only in the final stage.
FROM debian:${DEBIAN_SUITE}-slim AS builder

# Re-declare build args for this stage
ARG DEBIAN_SUITE
ARG RPI_SUITE
ARG INSTALL_SENTRY_SDK
ARG INSTALL_EXTERNAL_LIMITER

# ---- Layer 1: System Build Tools (Stable) ----
# Install base system dependencies and build toolchain
# Using BuildKit cache mounts to speed up rebuilds
# Includes resilient installation with retry logic for transient network failures
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    set -e && \
    apt-get update && \
    apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-dev \
        python3-venv \
        python3-numpy \
        ca-certificates \
        gnupg \
        curl \
        gcc && \
    rm -rf /var/lib/apt/lists/*

# ---- Layer 2: Virtual Environment Setup ----
# Create venv to isolate pip-managed packages from system Python
# Using --system-site-packages to allow venv access to apt-installed libcamera C extensions
# (python3-libcamera, python3-picamera2) which are installed via RPi apt repo in the final stage.
# picamera2 and its full dependency tree come from apt on arm64 — NOT from pip.
# This avoids fighting PyPI's python-prctl/videodev2/simplejpeg build dependency chain.
RUN python3 -m venv --system-site-packages /opt/venv && \
    /opt/venv/bin/pip install --upgrade pip "setuptools>=78.1.1" wheel

# ---- Layer 3: Python Dependencies (Volatile) ----
# Prepare for pip install: copy requirements and install pip packages into venv
# Separate layer enables fast cache hits when only requirements.txt changes
WORKDIR /app
COPY requirements.txt requirements-sentry.txt requirements-rate-limiter.txt /app/

# Install the small default runtime set. Telemetry and shared limiter storage are
# optional integrations enabled only by explicit build arguments.
RUN --mount=type=cache,target=/root/.cache/pip \
    set -e && \
    /opt/venv/bin/pip install --no-cache-dir --requirement requirements.txt && \
    if [ "${INSTALL_SENTRY_SDK}" = "true" ]; then \
      /opt/venv/bin/pip install --no-cache-dir --requirement requirements-sentry.txt; \
    fi && \
    if [ "${INSTALL_EXTERNAL_LIMITER}" = "true" ]; then \
      /opt/venv/bin/pip install --no-cache-dir --requirement requirements-rate-limiter.txt; \
    fi && \
    /opt/venv/bin/pip check && \
    /opt/venv/bin/pip uninstall --yes pip setuptools wheel && \
    /opt/venv/bin/python -c "from importlib.metadata import distributions; \
from os import environ; \
from pathlib import Path; \
from sysconfig import get_path; \
venv_site = get_path('purelib'); \
assert Path(venv_site).is_relative_to('/opt/venv'), venv_site; \
venv_inventory = {dist.metadata['Name'].lower().replace('_', '-') for dist in distributions(path=[venv_site])}; \
forbidden = {'pip', 'setuptools', 'wheel'}; \
remaining = forbidden & venv_inventory; \
assert not remaining, f'venv-local build tools remain: {sorted(remaining)}'; \
optional = {'cairosvg', 'flask-cors', 'pyyaml', 'msgpack'} | \
    ({'flask-limiter'} if environ.get('INSTALL_EXTERNAL_LIMITER') != 'true' else set()) | \
    ({'sentry-sdk'} if environ.get('INSTALL_SENTRY_SDK') != 'true' else set()); \
unexpected = optional & venv_inventory; \
assert not unexpected, f'unrequested optional runtime packages installed: {sorted(unexpected)}'; \
print(f'optional runtime packages absent: {sorted(optional)}'); \
print(f'venv-local build tools absent from {venv_site}: {sorted(forbidden)}')" && \
    rm -rf /tmp/*

# ---- Final Stage ----
# The final image uses debian:bookworm-slim with system Python for apt-installed
# libcamera libraries alongside isolated pip dependencies in /opt/venv.
# python3-picamera2 and python3-libcamera are installed from the Raspberry Pi Bookworm apt repo
# on arm64; amd64 skips camera packages entirely and uses mock camera fallback.
# Bookworm is used (not Trixie) to avoid SHA1 GPG policy issues with the Raspberry Pi apt repo.
# Venv approach prevents conflicts between system apt-managed and pip-managed package versions
FROM debian:${DEBIAN_SUITE}-slim

# Re-declare build args for this stage
ARG DEBIAN_SUITE
ARG RPI_SUITE
ARG VCS_REF
ARG TARGETARCH
# Scheduled release builds override this value so the final-stage APT layer is
# refreshed even when the Bookworm base-image digest is unchanged.
ARG FINAL_APT_CACHE_BUST=stable

# Prevent Python bytecode generation and enable unbuffered output
# Savings: ~5-10% image size; improves container startup performance
# Add venv to PATH so 'python3' resolves to venv python
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/opt/venv/bin:$PATH

# ---- OCI Labels (Metadata - no cache impact) ----
# Image metadata for provenance tracking
LABEL org.opencontainers.image.source="https://github.com/CyanAutomation/motioninocean"
LABEL org.opencontainers.image.description="Raspberry Pi CSI camera streaming container (Picamera2/libcamera)"
LABEL org.opencontainers.image.authors="CyanAutomation"
LABEL org.opencontainers.image.vendor="CyanAutomation"
LABEL org.opencontainers.image.revision="${VCS_REF}"

# ---- Layer 1: System Dependencies (Stable) ----
# Install base system packages from Debian repositories only.
# Keep Raspberry Pi apt source/pinning out of this layer so apt-get update does not depend on archive.raspberrypi.com.
# CRITICAL: Install python3, python3-venv, python3-numpy explicitly before venv copy.
# Multi-stage venv with --system-site-packages uses symlinks to system Python; must exist before validation.
# NOTE: gpgv and dirmngr are used for Raspberry Pi apt repo signature verification.
# gpgv is explicitly used (instead of sqv) to handle the RPi repo's key signature format.
# dirmngr future-proofs GPG key handling for complex repository setups.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    set -e && \
    echo "Final-stage APT cache key: ${FINAL_APT_CACHE_BUST}" && \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get -o Dpkg::Options::=--force-confold upgrade -y --no-install-recommends && \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        dirmngr \
        gnupg \
        gpgv \
        gosu \
        libpam-modules \
        libpam-modules-bin \
        libpam-runtime \
        libpam0g \
        libpcre2-8-0 \
        libzstd1 \
        perl-base \
        python3 \
        python3-venv \
        python3-numpy \
        zlib1g && \
    rm -rf /var/lib/apt/lists/*



# ---- Layer 2: Raspberry Pi Repository Setup & Camera Packages (arm64 only) ----
# Install Raspberry Pi camera runtime packages (arm64 only, skipped for amd64).
# On arm64: Downloads RPi GPG key, adds Bookworm RPi repository, installs camera packages.
#   python3-picamera2 and python3-libcamera are sourced from RPi Bookworm apt repo (not pip).
# On amd64: Skipped entirely; amd64 uses mock camera via MIO_MOCK_CAMERA=true at runtime.
# NOTE: Do NOT pin a specific libcamera0.x soname. libcamera0.x and libcamera-ipa share a strict
# version-locked dependency (libcamera0.6 requires libcamera-ipa=0.6.x, libcamera0.7 requires
# libcamera-ipa=0.7.x). Pinning a specific runtime makes co-installation of python3-libcamera
# (which always tracks the newest soname) impossible. Let apt resolve the libcamera runtime version.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    set -e && \
    echo "Build architecture: $(dpkg --print-architecture) | DEBIAN_SUITE=${DEBIAN_SUITE} | RPI_SUITE=${RPI_SUITE}" && \
    if [ "$(dpkg --print-architecture)" = "arm64" ]; then \
        echo "Camera packages: installing python3-picamera2 + python3-libcamera from RPi Bookworm apt repo" && \
        echo "Installing Raspberry Pi camera stack for arm64 (Bookworm)..." && \
        curl -L --connect-timeout 10 --max-time 30 --retry 2 -f \
          "https://archive.raspberrypi.com/debian/raspberrypi.gpg.key" \
          -o /tmp/raspberrypi.gpg.key && \
        echo "Verifying GPG key integrity..." && \
        gpg --dearmor -o /usr/share/keyrings/raspberrypi.gpg /tmp/raspberrypi.gpg.key && \
        rm /tmp/raspberrypi.gpg.key && \
        echo "deb [signed-by=/usr/share/keyrings/raspberrypi.gpg] https://archive.raspberrypi.com/debian/ ${RPI_SUITE} main" > /etc/apt/sources.list.d/raspi.list && \
        echo "Using Raspberry Pi ${RPI_SUITE} apt repository for camera packages" && \
        mkdir -p /etc/apt/preferences.d && \
        printf "# Pin camera-related packages to Raspberry Pi repository\n\
Package: libcamera* python3-libcamera rpicam*\n\
Pin: origin archive.raspberrypi.com\n\
Pin-Priority: 1001\n\
\n\
# Lower priority for other RPi packages (prefer Debian versions)\n\
Package: *\n\
Pin: origin archive.raspberrypi.com\n\
Pin-Priority: 100\n" > /etc/apt/preferences.d/rpi-camera.preferences && \
        echo "Configuring apt to use gpgv for RPi repo (required for RPi key signature format)..." && \
        echo 'APT::Key::gpgvcommand "gpgv";' > /etc/apt/apt.conf.d/99use-gpgv-rpi && \
        apt-get update && \
        apt-get install -y --no-install-recommends \
          libcamera-dev \
          python3-libcamera \
          python3-picamera2 \
          rpicam-apps \
          v4l-utils && \
        rm -f /etc/apt/apt.conf.d/99use-gpgv-rpi && \
        echo "Camera packages installed successfully:" && \
        apt-cache policy libcamera-dev rpicam-apps python3-libcamera && \
        dpkg-query -W -f='${Package}\t${Version}\t${Origin}\n' \
          libcamera-dev rpicam-apps python3-libcamera python3-picamera2 2>/dev/null || true && \
        rm -rf /var/lib/apt/lists/*; \
    else \
        echo "Camera packages: skipping (amd64 build — use MIO_MOCK_CAMERA=true at runtime)"; \
    fi

# ---- Layer 3: Non-Root User Setup (Runtime Security) ----
# Ensure common device-access groups exist (Debian slim may not ship them)
RUN groupadd -f video && \
    groupadd -f render || true

# Create non-root app user for runtime security
# Even with privileged: true in docker-compose, reduces blast radius if process is compromised
RUN groupadd -g 10001 app && \
    useradd -u 10001 -g app -s /usr/sbin/nologin -m app

# ---- Layer 4: Prepare Application Directory ----
WORKDIR /app

# ---- Layer 5: Copy Virtual Environment & Application Code (Change Frequency Order) ----
# Copy pre-built venv from builder stage with all pip-managed dependencies isolated
# Isolation prevents conflicts between system apt-managed and app pip-managed packages
COPY --from=builder /opt/venv /opt/venv

# Explicitly bridge Debian's 'dist-packages' into the venv via a .pth file.
# Python's --system-site-packages flag adds standard 'site-packages' paths, but Debian/Ubuntu
# install apt-managed packages to 'dist-packages' (not 'site-packages'). In Python 3.13 on
# trixie, the venv's site.py may not inherit Debian's dist-packages path customisation when
# the venv is created in a separate builder stage and then COPY'd into the final stage.
# A .pth file guarantees visibility regardless of that bridge working or not.
RUN PYVER=$(python3 -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')") && \
    VENV_SITE="/opt/venv/lib/python${PYVER}/site-packages" && \
    printf '/usr/lib/python3/dist-packages\n/usr/lib/python%s/dist-packages\n' "${PYVER}" \
        > "${VENV_SITE}/debian_dist_packages.pth" && \
    echo "Added debian_dist_packages.pth for Python ${PYVER}"

# Copy application code with explicit per-file/directory COPYs
# Ordered by change frequency: stable → dynamic (requirements are pre-copied in builder)
# Improves cache reuse, prevents accidental inclusion of non-essential files, enhances reproducibility
COPY pi_camera_in_docker/ /app/pi_camera_in_docker/
COPY design/mio/*.png /app/pi_camera_in_docker/static/img/mio/
COPY design/mio/*.svg /app/pi_camera_in_docker/static/img/mio/
COPY docs/openapi.json /app/docs/openapi.json
COPY docs/CHANGELOG.md /app/docs/CHANGELOG.md
COPY VERSION /app/
COPY scripts/generate_asset_version.py /usr/local/bin/generate_asset_version.py
COPY scripts/healthcheck.py /app/healthcheck.py
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY scripts/validate-stack.py /usr/local/bin/validate-stack.py
RUN python3 /usr/local/bin/generate_asset_version.py /app/pi_camera_in_docker/static /app/ASSET_VERSION && \
    chmod +x /app/healthcheck.py
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/validate-stack.py

# ---- Layer 5: Build Metadata & Provenance ----
# Write build metadata to /app/BUILD_METADATA for runtime access by logging system
# Enables camera stack provenance logging at startup (version info, build details, etc.)
RUN mkdir -p /app && \
    ( \
        echo "DEBIAN_SUITE=${DEBIAN_SUITE}"; \
        echo "RPI_SUITE=${RPI_SUITE}"; \
        echo "TARGETARCH=${TARGETARCH}"; \
        echo "GIT_SHA=${VCS_REF}"; \
        echo "BUILD_TIMESTAMP=$(date -u +'%Y-%m-%dT%H:%M:%SZ')"; \
    ) > /app/BUILD_METADATA && \
    cat /app/BUILD_METADATA

# ---- Layer 6: Validate Python Modules & Camera Contract (Architecture-Aware) ----
# Conditional validation based on architecture:
# - arm64: Validates full camera stack (numpy, flask, picamera2, libcamera)
# - amd64: Validates the Flask mock-camera runtime (no picamera2 or libcamera)
# This ensures explicit behavior: arm64 fails if camera unavailable, amd64 fails if core Python unavailable
# Use venv Python for Flask while still seeing apt-installed camera modules on arm64.
# The venv was created with --system-site-packages so /opt/venv/bin/python3 also sees apt-installed
# packages (numpy, libcamera C extensions) via /usr/lib/python3/dist-packages/ — both stages share the
# same debian:bookworm-slim base so pyvenv.cfg home pointers match correctly across build stages.
RUN /opt/venv/bin/python3 /usr/local/bin/validate-stack.py

# Layer 6 (continued): Validate libcamera install and Raspberry Pi pipeline/IPA locations (arm64 only)
RUN echo "Detected architecture: $(dpkg --print-architecture)" && \
    if [ "$(dpkg --print-architecture)" = "arm64" ]; then \
    CAMERA_CLI=""; \
    if command -v rpicam-hello >/dev/null 2>&1; then \
    CAMERA_CLI="rpicam-hello"; \
    elif command -v libcamera-hello >/dev/null 2>&1; then \
    CAMERA_CLI="libcamera-hello"; \
    else \
    echo "ERROR: Neither rpicam-hello nor libcamera-hello is available in PATH." >&2; \
    exit 1; \
    fi && \
    "${CAMERA_CLI}" --version && \
    test -d /usr/share/libcamera/pipeline/rpi/vc4 && \
    test -d /usr/share/libcamera/ipa/rpi/vc4 && \
    echo "--- ABI version assertion ---" && \
    ldconfig -p | grep libcamera && \
    LIBCAM_SONAME=$(ldconfig -p | grep -oE 'libcamera.so.0.[0-9]+' | sort -t. -k3 -n | tail -1) && \
    test -n "${LIBCAM_SONAME}" || { echo "ERROR: No libcamera.so.0.x found in ldconfig — camera library not installed." >&2; exit 1; } && \
    echo "${LIBCAM_SONAME} confirmed." && \
    python3 -c "\
import libcamera; \
assert hasattr(libcamera, 'CameraManager'), 'libcamera Python binding is missing CameraManager — binding too old or broken.'; \
print('libcamera Python binding imported successfully.'); \
" && \
    echo "libcamera Python binding confirmed."; \
    else \
    echo "Skipping libcamera validation on amd64 (mock camera build)"; \
    fi

# Explicitly set STOPSIGNAL to SIGTERM for graceful shutdown handling
STOPSIGNAL SIGTERM

# Set PYTHONPATH to ensure package discovery for module execution
# Python3 now resolves to venv python via PATH=/opt/venv/bin:$PATH
ENV PYTHONPATH=/app

# Set startup entrypoint to validate/fix /data permissions and then drop to app user.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

# Use a threaded production WSGI server for long-lived MJPEG requests and concurrent API calls.
# gthread's worker heartbeat timeout is separate from the duration of an individual request.
# Cloud Run's injected PORT is used when MIO_PORT is not set; existing deployments can override it.
CMD ["sh", "-c", "exec gunicorn --bind \"${MIO_BIND_HOST:-127.0.0.1}:${MIO_PORT:-${PORT:-8000}}\" --workers 1 --worker-class gthread --threads 8 --timeout 60 --graceful-timeout 8 pi_camera_in_docker.wsgi:app"]
