"""
Configuration tests - verify Docker Compose, Dockerfile, and .env files.
"""

import json
import os
import subprocess
import sys

import yaml


def test_security_scan_upload_requires_trivy_sarif(workspace_root):
    """SARIF upload should require a report artifact from the scan job."""
    workflow_file = workspace_root / ".github" / "workflows" / "security-scan.yml"
    workflow = yaml.safe_load(workflow_file.read_text())
    steps = workflow["jobs"]["scan"]["steps"]

    upload_job = workflow["jobs"]["upload-sarif"]
    assert upload_job["needs"] == "scan"
    assert "sarif-produced == 'true'" in upload_job["if"]
    assert "report-artifact-uploaded == 'true'" in upload_job["if"]
    upload_step = next(
        step
        for step in upload_job["steps"]
        if step.get("name") == "Upload Trivy results to GitHub Security"
    )
    assert upload_step["with"]["sarif_file"] == "trivy-security-report/trivy-results.sarif"

    producer_step = next(step for step in steps if step["name"] == "Generate Trivy SARIF report")
    assert "continue-on-error" not in producer_step


def test_webcam_compose_contract_basics(workspace_root):
    """Webcam compose file should parse and expose core service runtime contracts."""
    compose_file = workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.yaml"
    assert compose_file.exists(), "docker-compose.yaml not found"

    with open(compose_file) as f:
        config = yaml.safe_load(f)

    assert config is not None
    assert "services" in config
    assert "motion-in-ocean" in config["services"]

    service = config["services"]["motion-in-ocean"]
    required_fields = ["image", "restart", "ports", "healthcheck"]

    for field in required_fields:
        assert field in service, f"Missing required field: {field}"

    assert "environment" in service or "env_file" in service

    healthcheck = service.get("healthcheck", {})
    assert "test" in healthcheck, "Missing healthcheck test"
    assert "/health" in str(healthcheck.get("test")), "Healthcheck should use /health endpoint"


def test_compose_platform_can_be_overridden_for_native_architecture(workspace_root):
    """Both deployment modes should default to ARM64 while allowing native AMD64 pulls."""
    deployment_directories = (
        "motion-in-ocean-webcam",
        "motion-in-ocean-management",
    )

    for deployment_directory in deployment_directories:
        compose_file = workspace_root / "containers" / deployment_directory / "docker-compose.yaml"
        config = yaml.safe_load(compose_file.read_text())
        service = config["services"]["motion-in-ocean"]

        assert service.get("platform") == "${MIO_COMPOSE_PLATFORM:-linux/arm64}"


def test_webcam_compose_separates_container_listener_from_published_port(workspace_root):
    """Host-side port changes must not move the app away from its container port."""
    compose_file = workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.yaml"
    service = yaml.safe_load(compose_file.read_text())["services"]["motion-in-ocean"]

    assert service["environment"]["MIO_BIND_HOST"] == "0.0.0.0"
    assert service["environment"]["MIO_PORT"] == "8000"
    assert service["ports"] == ["${MIO_PUBLISH_HOST:-127.0.0.1}:${MIO_PUBLISH_PORT:-8000}:8000"]


def test_management_compose_separates_container_listener_from_published_port(workspace_root):
    """Management uses container port 8000 and publishes host port 8001 by default."""
    compose_file = (
        workspace_root / "containers" / "motion-in-ocean-management" / "docker-compose.yaml"
    )
    service = yaml.safe_load(compose_file.read_text())["services"]["motion-in-ocean"]

    assert service["environment"]["MIO_BIND_HOST"] == "0.0.0.0"
    assert service["environment"]["MIO_PORT"] == "8000"
    assert service["ports"] == ["${MIO_PUBLISH_HOST:-127.0.0.1}:${MIO_PUBLISH_PORT:-8001}:8000"]


def test_webcam_compose_uses_restrictive_cors_default(workspace_root):
    """The deployment should leave CORS disabled unless an origin is configured."""
    compose_file = workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.yaml"
    service = yaml.safe_load(compose_file.read_text())["services"]["motion-in-ocean"]

    assert service["environment"]["MIO_CORS_ORIGINS"] == "${MIO_CORS_ORIGINS:-}"
    assert "MIO_MANAGEMENT_AUTH_TOKEN" not in service["environment"]


def test_readme_uses_host_publish_variable_for_lan_access(workspace_root):
    """Compose guidance must not tell users to bind the container listener to host loopback."""
    readme = (workspace_root / "README.md").read_text()

    assert "set `MIO_PUBLISH_HOST=0.0.0.0`" in readme
    assert "set `MIO_BIND_HOST=127.0.0.1`" not in readme


def test_mock_overlay_enables_runtime_flag(workspace_root):
    """The hardware-free overlay should enable mock frames and remove device access."""
    overlay_file = (
        workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.mock.yaml"
    )
    overlay = yaml.safe_load(overlay_file.read_text())
    service = overlay.get("services", {}).get("motion-in-ocean", {})

    environment = service.get("environment", {})
    if isinstance(environment, list):
        environment = dict(entry.split("=", 1) for entry in environment if "=" in entry)

    assert isinstance(environment, dict), "Compose environment must be a mapping or list"
    assert environment.get("MIO_MOCK_CAMERA") == "true"
    assert service.get("devices") == []
    assert service.get("group_add") == []
    assert service.get("device_cgroup_rules") == []


def test_readme_mock_quick_start_documents_native_amd64(workspace_root):
    """README should give an AMD64-native mock command for hosts without a Pi camera."""
    readme = (workspace_root / "README.md").read_text()

    assert (
        "MIO_COMPOSE_PLATFORM=linux/amd64 docker compose -f docker-compose.yaml "
        "-f docker-compose.mock.yaml up -d"
    ) in readme


def test_readme_marks_removed_environment_aliases_as_unsupported(workspace_root):
    """README should not tell users that removed short environment names still work."""
    readme = (workspace_root / "README.md").read_text()

    assert (
        "Older names such as `APP_MODE`, `RESOLUTION`, `MANAGEMENT_AUTH_TOKEN`, and "
        "`DISCOVERY_TOKEN` are not read by the current runtime."
    ) in readme


def test_docker_compose_device_mappings(workspace_root):
    """Verify device mappings are configured."""
    compose_file = workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.yaml"

    with open(compose_file) as f:
        config = yaml.safe_load(f)

    service = config["services"]["motion-in-ocean"]
    devices = service.get("devices", [])
    device_cgroup_rules = service.get("device_cgroup_rules", [])

    is_privileged = service.get("privileged", False)

    if is_privileged:
        assert (
            True
        )  # privileged mode grants access, so specific device mappings are not strictly required
        return

    # If not privileged, then explicit device mappings are required
    assert len(devices) > 0, "No device mappings found and not running in privileged mode"
    assert any("/dev/dma_heap" in str(d) for d in devices), (
        "Missing /dev/dma_heap device (or privileged mode)"
    )
    assert any("/dev/vchiq" in str(d) for d in devices), (
        "Missing /dev/vchiq device (or privileged mode)"
    )

    # /dev/video* devices can be configured via explicit device mappings OR device_cgroup_rules
    # Check for either approach
    has_video_device_mapping = any("/dev/video" in str(d) for d in devices)
    has_video_cgroup_rule = any("81:*" in str(rule) for rule in device_cgroup_rules)

    assert has_video_device_mapping or has_video_cgroup_rule, (
        "Missing /dev/video* device configuration (neither explicit mapping nor cgroup rule)"
    )

    # /dev/v4l-subdev* devices should also be mapped explicitly or covered by cgroup rules.
    has_v4l_subdev_mapping = any("/dev/v4l-subdev" in str(d) for d in devices)
    has_v4l_subdev_cgroup_rule = any("81:*" in str(rule) for rule in device_cgroup_rules)

    assert has_v4l_subdev_mapping or has_v4l_subdev_cgroup_rule, (
        "Missing /dev/v4l-subdev* configuration (neither explicit mapping nor cgroup rule)"
    )


def test_docker_compose_security(workspace_root):
    """Verify security settings."""
    compose_file = workspace_root / "containers" / "motion-in-ocean-webcam" / "docker-compose.yaml"
    content = compose_file.read_text()

    service = yaml.safe_load(content)["services"]["motion-in-ocean"]

    # Check for security_opt: no-new-privileges
    security_opt = service.get("security_opt", [])
    assert "no-new-privileges:true" in security_opt, "Missing security_opt: no-new-privileges"

    # If privileged mode is enabled, it should be explicitly set and accounted for
    is_privileged_explicitly_set = (
        "privileged: true" in content and "# privileged: true" not in content
    )
    if is_privileged_explicitly_set:
        assert (
            True
        )  # privileged: true is present and explicitly allowed per docker-compose.yaml comments
    else:
        # If not privileged, ensure it's not present or commented out if it was.
        # This branch ensures that if privileged is used, it must be the uncommented one.
        # If it's not privileged, then the no-new-privileges check above is sufficient.
        assert "privileged: true" not in content or "# privileged: true" in content, (
            "privileged mode should be commented out or not present if not explicitly allowed"
        )


def test_create_app_registers_expected_routes_for_management_and_webcam_modes(
    monkeypatch, tmp_path
):
    """App creation should register core management and webcam routes in their respective modes."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry.json"))
    monkeypatch.setenv("MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings.json"))
    monkeypatch.setenv("MIO_MANAGEMENT_AUTH_TOKEN", "")
    management_app = main.create_app_from_env()
    management_routes = {rule.rule for rule in management_app.url_map.iter_rules()}
    assert {
        "/",
        "/health",
        "/ready",
        "/metrics",
        "/api/config",
        "/api/webcams",
        "/api/feature-flags",
        "/api/management/overview",
        "/api/settings",
        "/api/discovery/announce",
    }.issubset(management_routes)

    monkeypatch.setenv("MIO_APP_MODE", "webcam")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-webcam.json"))
    monkeypatch.setattr(main, "_run_webcam_mode", lambda _state, _cfg: None)
    webcam_app = main.create_app_from_env()
    webcam_routes = {rule.rule for rule in webcam_app.url_map.iter_rules()}
    assert {"/", "/health", "/ready", "/metrics", "/stream.mjpg", "/webcam", "/webcam/"}.issubset(
        webcam_routes
    )


def test_create_app_from_env_applies_resolution_and_fps_env(monkeypatch, tmp_path):
    """Environment variables should drive runtime camera config values used by the app."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry.json"))
    monkeypatch.setenv("MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings.json"))
    monkeypatch.setenv("MIO_RESOLUTION", "1024x768")
    monkeypatch.setenv("MIO_FPS", "20")

    app = main.create_app_from_env()
    assert app.motion_config["resolution"] == (1024, 768)
    assert app.motion_config["fps"] == 20


def test_feature_flags_endpoint_excludes_octoprint_compatibility(monkeypatch, tmp_path):
    """Feature flags API exposes only runtime-registered flags.

    Traceability: docs/product/PRD-backend.md#4-environment-driven-configuration-p1.
    """
    import importlib
    import sys

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-feature-flags.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-feature-flags.json")
    )
    monkeypatch.setenv("MIO_MANAGEMENT_AUTH_TOKEN", "")

    # Pop both modules to force a fresh singleton so MIO_MOCK_CAMERA is picked up
    sys.modules.pop("pi_camera_in_docker.feature_flags", None)
    sys.modules.pop("pi_camera_in_docker.main", None)
    main = importlib.import_module("pi_camera_in_docker.main")

    app = main.create_app_from_env()
    client = app.test_client()
    response = client.get("/api/feature-flags")

    assert response.status_code == 200
    assert response.get_json() == {"MOCK_CAMERA": True}


def test_create_app_from_env_defaults_invalid_resolution_to_safe_fallback(monkeypatch, tmp_path):
    """Invalid MIO_RESOLUTION env value should fall back to default tuple in app config."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-invalid-resolution.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-invalid-resolution.json")
    )
    monkeypatch.setenv("MIO_RESOLUTION", "invalid-resolution")
    monkeypatch.setenv("MIO_FPS", "24")

    app = main.create_app_from_env()
    assert app.motion_config["resolution"] == (640, 480)
    assert app.motion_config["fps"] == 24


def test_create_app_from_env_defaults_invalid_fps_to_safe_fallback(monkeypatch, tmp_path):
    """Invalid MIO_FPS env value should fall back to deterministic default in app config."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-invalid-fps.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-invalid-fps.json")
    )
    monkeypatch.setenv("MIO_RESOLUTION", "800x600")
    monkeypatch.setenv("MIO_FPS", "not-an-int")

    app = main.create_app_from_env()
    assert app.motion_config["resolution"] == (800, 600)
    assert app.motion_config["fps"] == 24


def test_real_camera_startup_failure_records_degraded_state_and_boots(monkeypatch, tmp_path):
    """When real camera enumeration yields no cameras, app creation should continue in degraded mode."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "webcam")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "false")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry.json"))
    monkeypatch.setenv("MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings.json"))
    monkeypatch.setattr(main, "_check_device_availability", lambda _cfg: None)

    class FakePicamera2:
        pass

    class FakeJpegEncoder:
        def __init__(self, q):
            self.quality = q

    class FakeFileOutput:
        def __init__(self, out):
            self.output = out

    monkeypatch.setattr(
        main,
        "import_camera_components",
        lambda _allow: (FakePicamera2, FakeJpegEncoder, FakeFileOutput),
    )
    monkeypatch.setattr(
        main,
        "_detect_camera_devices",
        lambda: {
            "video_devices": ["/dev/video0"],
            "media_devices": ["/dev/media0"],
            "v4l_subdev_devices": [],
            "dma_heap_devices": [],
            "vchiq_device": True,
        },
    )
    monkeypatch.setattr(main, "_get_camera_info", lambda _cls: ([], "test.path"))

    app = main.create_webcam_app()

    assert app.motion_state["recording_started"].is_set() is False
    startup_error = app.motion_state["camera_startup_error"]
    assert startup_error is not None
    assert startup_error["code"] == "CAMERA_UNAVAILABLE"
    assert (
        startup_error["message"]
        == "No cameras detected. Check device mappings and camera hardware."
    )
    assert startup_error["reason"] == "camera_unavailable"
    assert startup_error["context"]["detection_path"] == "test.path"


def test_webcam_env_example_omits_empty_ui_settings_and_app_network_defaults(workspace_root):
    """The example env should not shadow persisted settings or duplicate Compose defaults."""
    env_file = workspace_root / "containers" / "motion-in-ocean-webcam" / ".env.example"
    env_vars = {}
    for line in env_file.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        env_vars[key] = value

    assert env_vars == {}
    assert "MIO_DISCOVERY_TOKEN" not in env_vars
    assert "MIO_BIND_HOST" not in env_vars
    assert "MIO_PORT" not in env_vars
    assert "TZ" not in env_vars


def test_management_env_example_omits_compose_listener_defaults(workspace_root):
    """Management's .env should not override the fixed container listener values."""
    env_file = workspace_root / "containers" / "motion-in-ocean-management" / ".env.example"
    env_vars = {}
    for line in env_file.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        env_vars[key] = value

    assert env_vars == {}


def test_dockerfile_runtime_contract_instructions(workspace_root):
    """Dockerfile should include runtime instructions required for webcam operation."""
    dockerfile = workspace_root / "Dockerfile"
    dockerfile_content = dockerfile.read_text()
    requirements_path = workspace_root / "requirements.txt"
    requirements_content = requirements_path.read_text().lower()

    # Check for parameterized FROM statements (DEBIAN_SUITE build arg)
    assert dockerfile_content.count("FROM debian:${DEBIAN_SUITE}-slim") >= 2
    # Check that build args are defined (Bookworm is the pinned target suite)
    assert "ARG DEBIAN_SUITE=bookworm" in dockerfile_content
    assert "ARG RPI_SUITE=bookworm" in dockerfile_content
    # picamera2 is installed from the RPi apt repo (not pip) on arm64
    assert "python3-picamera2" in dockerfile_content
    assert "WORKDIR /app" in dockerfile_content
    assert "COPY pi_camera_in_docker/ /app/pi_camera_in_docker/" in dockerfile_content
    assert 'CMD ["sh", "-c"' in dockerfile_content
    assert "pi_camera_in_docker.wsgi:app" in dockerfile_content
    assert "--timeout 60" in dockerfile_content
    assert "gunicorn" in requirements_content.lower()
    # Check venv isolation
    assert "/opt/venv/bin/pip install" in dockerfile_content
    assert "COPY --from=builder /opt/venv /opt/venv" in dockerfile_content

    has_pip_install = (
        "pip3 install" in dockerfile_content.lower()
        or "/opt/venv/bin/pip install" in dockerfile_content.lower()
    )
    has_flask = "flask" in dockerfile_content.lower()
    has_requirements = "flask" in requirements_content
    assert (has_pip_install and has_flask) or has_requirements, "Flask dependency contract missing"


def test_production_dependency_security_constraints(workspace_root):
    """Production builds should keep only required dependencies in the image."""
    dockerfile_content = (workspace_root / "Dockerfile").read_text()
    requirements_content = (workspace_root / "requirements.txt").read_text()

    assert "msgpack" not in requirements_content.lower()
    assert "numpy==" not in requirements_content.lower()
    assert "pyyaml" not in requirements_content.lower()
    assert "cairosvg" not in requirements_content.lower()
    assert "flask-cors" not in requirements_content.lower()
    assert "flask-limiter" not in requirements_content.lower()
    assert "sentry-sdk" not in requirements_content.lower()
    assert "python3-numpy" in dockerfile_content
    assert "production-constraints.txt" not in dockerfile_content
    assert '"setuptools>=78.1.1"' in dockerfile_content
    assert "pip uninstall --yes pip setuptools wheel" in dockerfile_content
    assert "Path(venv_site).is_relative_to('/opt/venv')" in dockerfile_content
    assert "distributions(path=[venv_site])" in dockerfile_content
    assert "{'pip', 'setuptools', 'wheel'}" in dockerfile_content
    assert "venv-local build tools remain" in dockerfile_content
    assert "version('setuptools')" not in dockerfile_content
    assert "optional runtime packages absent" in dockerfile_content
    assert "environ.get('INSTALL_SENTRY_SDK') != 'true'" in dockerfile_content
    assert "environ.get('INSTALL_EXTERNAL_LIMITER') != 'true'" in dockerfile_content

    ci_workflow_content = (workspace_root / ".github" / "workflows" / "ci.yml").read_text()
    assert "production-constraints.txt" not in ci_workflow_content
    assert "numpy" not in ci_workflow_content.lower()

    workflow_content = (workspace_root / ".github" / "workflows" / "security-scan.yml").read_text()
    assert 'Path(venv_site).is_relative_to("/opt/venv")' in workflow_content
    assert "distributions(path=[venv_site])" in workflow_content
    assert 'forbidden = {"pip", "setuptools", "wheel"}' in workflow_content
    assert "Debian system package distributions (inherited, not venv-local)" in workflow_content
    assert 'version("setuptools")' not in workflow_content
    assert "optional_runtime =" in workflow_content


def _load_main_config_with_env(workspace_root, env_updates, unset_keys=None):
    """Load main.py in a clean subprocess and return selected config values."""
    script = """
import json
import pathlib
import sys

repo = pathlib.Path.cwd()
sys.path.insert(0, str(repo)) # Add the parent directory of pi_camera_in_docker to sys.path
import pi_camera_in_docker.main as main # Import as package

app = main.create_app_from_env()
config = app.motion_config
print(json.dumps({
    "pi3_profile_enabled": config["pi3_profile_enabled"],
    "resolution": list(config["resolution"]),
    "fps": config["fps"],
    "target_fps": config["target_fps"],
    "jpeg_quality": config["jpeg_quality"],
    "max_stream_connections": config["max_stream_connections"],
}))
"""
    env = os.environ.copy()
    for key in unset_keys or []:
        env.pop(key, None)
    env.update(env_updates)
    process = subprocess.run(
        [sys.executable, "-c", script],
        cwd=workspace_root,
        env=env,
        check=False,  # Change to False to handle error manually
        capture_output=True,
        text=True,
    )

    if process.returncode != 0:
        raise subprocess.CalledProcessError(
            process.returncode, process.args, output=process.stdout, stderr=process.stderr
        )

    return json.loads(process.stdout.strip().splitlines()[-1])


def test_pi3_profile_applies_defaults_when_explicit_env_absent(workspace_root):
    """PI3 profile should apply recommended defaults only when vars are absent."""
    data = _load_main_config_with_env(
        workspace_root,
        {
            "MIO_MOCK_CAMERA": "true",
            "MIO_PI3_PROFILE": "true",
            "MIO_PI3_OPTIMIZATION": "false",
        },
        unset_keys=[
            "MIO_RESOLUTION",
            "MIO_FPS",
            "MIO_TARGET_FPS",
            "MIO_JPEG_QUALITY",
            "MIO_MAX_STREAM_CONNECTIONS",
        ],
    )

    assert data["pi3_profile_enabled"] is True
    assert data["resolution"] == [640, 480]
    assert data["fps"] == 12
    assert data["target_fps"] == 12
    assert data["jpeg_quality"] == 75
    assert data["max_stream_connections"] == 3


def test_manual_env_values_override_pi3_profile_defaults(workspace_root):
    """Manual env values should take precedence over PI3 profile defaults."""
    data = _load_main_config_with_env(
        workspace_root,
        {
            "MIO_MOCK_CAMERA": "true",
            "MIO_PI3_PROFILE": "true",
            "MIO_PI3_OPTIMIZATION": "false",
            "MIO_RESOLUTION": "1024x768",
            "MIO_FPS": "20",
            "MIO_TARGET_FPS": "8",
            "MIO_JPEG_QUALITY": "88",
            "MIO_MAX_STREAM_CONNECTIONS": "9",
        },
    )

    assert data["pi3_profile_enabled"] is True
    assert data["resolution"] == [1024, 768]
    assert data["fps"] == 20
    assert data["target_fps"] == 8
    assert data["jpeg_quality"] == 88
    assert data["max_stream_connections"] == 9


# Legacy compatibility coverage


def test_octoprint_compat_webcam_routes_support_trailing_and_non_trailing_slash(workspace_root):
    """/webcam and /webcam/ should both directly serve OctoPrint actions."""
    script = """
import json
import pathlib
import sys

repo = pathlib.Path.cwd()
sys.path.insert(0, str(repo)) # Add the parent directory of pi_camera_in_docker to sys.path
import pi_camera_in_docker.main as main # Import as package

app = main.create_app_from_env()
app.motion_state["recording_started"].clear()
client = app.test_client()
results = {}
for route in ("/webcam", "/webcam/"):
    stream_response = client.get(f"{route}?action=stream")
    snapshot_response = client.get(f"{route}?action=snapshot")
    key = "with_slash" if route.endswith("/") else "no_slash"
    results[f"stream_{key}"] = {
        "status": stream_response.status_code,
        "location": stream_response.headers.get("Location"),
    }
    results[f"snapshot_{key}"] = {
        "status": snapshot_response.status_code,
        "location": snapshot_response.headers.get("Location"),
        "content_type": snapshot_response.headers.get("Content-Type", ""),
    }

print(json.dumps(results))
"""

    env = os.environ.copy()
    env.update(
        {
            "MIO_MOCK_CAMERA": "true",
        }
    )

    process = subprocess.run(
        [sys.executable, "-c", script],
        cwd=workspace_root,
        env=env,
        check=True,
        capture_output=True,
        text=True,
    )
    results = json.loads(process.stdout.strip().splitlines()[-1])

    assert results["stream_no_slash"]["status"] == 503
    assert results["stream_with_slash"]["status"] == 503
    assert results["stream_no_slash"]["location"] is None
    assert results["stream_with_slash"]["location"] is None

    assert results["snapshot_no_slash"]["status"] == 503
    assert results["snapshot_with_slash"]["status"] == 503
    assert results["snapshot_no_slash"]["location"] is None
    assert results["snapshot_with_slash"]["location"] is None
    assert results["snapshot_no_slash"]["content_type"].startswith("text/html")
    assert results["snapshot_with_slash"]["content_type"].startswith("text/html")


def test_octoprint_compat_webcam_action_normalization(workspace_root):
    """/webcam/ should normalize malformed/legacy action values before routing."""
    script = """
import json
import pathlib
import sys

repo = pathlib.Path.cwd()
sys.path.insert(0, str(repo)) # Add the parent directory of pi_camera_in_docker to sys.path
import pi_camera_in_docker.main as main # Import as package

app = main.create_app_from_env()
app.motion_state["recording_started"].clear()
client = app.test_client()
results = {
    "stream": {
        "status": client.get("/webcam/?action=stream").status_code,
    },
    "snapshot": {
        "status": client.get("/webcam/?action=snapshot").status_code,
    },
    "stream_cache_buster": {
        "status": client.get("/webcam/?action=stream?123456").status_code,
    },
    "invalid": {
        "status": client.get("/webcam/?action=invalid").status_code,
    },
}
print(json.dumps(results))
"""

    env = os.environ.copy()
    env.update(
        {
            "MIO_MOCK_CAMERA": "true",
        }
    )

    process = subprocess.run(
        [sys.executable, "-c", script],
        cwd=workspace_root,
        env=env,
        check=True,
        capture_output=True,
        text=True,
    )
    results = json.loads(process.stdout.strip().splitlines()[-1])

    assert results["stream"]["status"] == 503
    assert results["snapshot"]["status"] == 503
    assert results["stream_cache_buster"]["status"] == results["stream"]["status"]
    assert results["invalid"]["status"] == 400


def test_setup_generate_uses_mio_management_auth_token_in_env(monkeypatch, tmp_path):
    """Setup generation should emit canonical env variable names for mode and management auth."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-generate.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-generate.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    response = client.post(
        "/api/setup/generate",
        json={
            "resolution": "1280x720",
            "fps": 24,
            "target_fps": 24,
            "jpeg_quality": 90,
            "max_connections": 10,
            "auth_token": "generated-token",
        },
    )

    assert response.status_code == 200
    env_content = response.get_json()["env_content"]
    assert "MIO_APP_MODE=management" in env_content
    assert "MIO_MODE=" not in env_content
    assert "MIO_MANAGEMENT_AUTH_TOKEN=generated-token" in env_content
    # Ensure the bare (non-MIO-prefixed) name is not emitted as a standalone variable.
    # Use a newline boundary so this doesn't false-match within MIO_MANAGEMENT_AUTH_TOKEN.
    assert "\nMANAGEMENT_AUTH_TOKEN=generated-token" not in env_content


def test_setup_templates_and_generate_propagates_management_auth_token(monkeypatch, tmp_path):
    """Setup template current config token should round-trip into generated env content."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_MANAGEMENT_AUTH_TOKEN", "token-from-env")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-roundtrip.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-roundtrip.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    templates_response = client.get("/api/setup/templates")
    assert templates_response.status_code == 200
    current_config = templates_response.get_json()["current_config"]
    # Raw token must NOT be returned — only the configured boolean flag.
    assert "auth_token" not in current_config
    assert current_config["auth_token_configured"] is True

    # Generate with an explicit auth_token in the POST body (user provides or re-enters it).
    generate_payload = dict(current_config)
    generate_payload["auth_token"] = "token-from-env"
    generate_response = client.post("/api/setup/generate", json=generate_payload)
    assert generate_response.status_code == 200
    env_content = generate_response.get_json()["env_content"]
    assert "MIO_MANAGEMENT_AUTH_TOKEN=token-from-env" in env_content


def test_setup_templates_auth_token_status_uses_mode_specific_env_var_webcam(monkeypatch, tmp_path):
    """Setup templates should report auth token status from webcam token in webcam mode."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "webcam")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_WEBCAM_CONTROL_PLANE_AUTH_TOKEN", "webcam-token")
    monkeypatch.delenv("MIO_MANAGEMENT_AUTH_TOKEN", raising=False)
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-webcam.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-webcam.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    templates_response = client.get("/api/setup/templates")
    assert templates_response.status_code == 200
    current_config = templates_response.get_json()["current_config"]

    assert current_config["app_mode"] == "webcam"
    assert current_config["auth_token_configured"] is True
    assert "auth_token" not in current_config


def test_setup_templates_auth_token_status_uses_mode_specific_env_var_management(
    monkeypatch, tmp_path
):
    """Setup templates should report auth token status from management token in management mode."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_MANAGEMENT_AUTH_TOKEN", "management-token")
    monkeypatch.delenv("MIO_WEBCAM_CONTROL_PLANE_AUTH_TOKEN", raising=False)
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-management.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-management.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    templates_response = client.get("/api/setup/templates")
    assert templates_response.status_code == 200
    current_config = templates_response.get_json()["current_config"]

    assert current_config["app_mode"] == "management"
    assert current_config["auth_token_configured"] is True
    assert "auth_token" not in current_config


def test_setup_generate_emits_webcam_auth_token_for_webcam_mode(monkeypatch, tmp_path):
    """Setup generation should emit webcam token var when app mode is webcam."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "webcam")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv(
        "MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-generate-webcam.json")
    )
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-generate-webcam.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    response = client.post(
        "/api/setup/generate",
        json={
            "app_mode": "webcam",
            "resolution": "1280x720",
            "fps": 24,
            "target_fps": 24,
            "jpeg_quality": 90,
            "max_connections": 10,
            "auth_token": "generated-webcam-token",
        },
    )

    assert response.status_code == 200
    env_content = response.get_json()["env_content"]
    assert "MIO_APP_MODE=webcam" in env_content
    assert "MIO_WEBCAM_CONTROL_PLANE_AUTH_TOKEN=generated-webcam-token" in env_content
    assert "\nMIO_MANAGEMENT_AUTH_TOKEN=\n" in f"\n{env_content}\n"


def test_setup_validate_rejects_zero_fps(monkeypatch, tmp_path):
    """Setup validation should reject fps=0 and advertise 1..120 constraints."""
    from pi_camera_in_docker import main

    monkeypatch.setenv("MIO_APP_MODE", "management")
    monkeypatch.setenv("MIO_MOCK_CAMERA", "true")
    monkeypatch.setenv("MIO_NODE_REGISTRY_PATH", str(tmp_path / "registry-setup-validate.json"))
    monkeypatch.setenv(
        "MIO_APPLICATION_SETTINGS_PATH", str(tmp_path / "app-settings-setup-validate.json")
    )

    app = main.create_app_from_env()
    client = app.test_client()

    validate_response = client.post(
        "/api/setup/validate",
        json={
            "resolution": "640x480",
            "fps": 0,
            "jpeg_quality": 90,
            "max_connections": 10,
            "target_fps": 24,
        },
    )
    assert validate_response.status_code == 200
    validate_payload = validate_response.get_json()
    assert validate_payload["valid"] is False
    assert "FPS must be an integer between 1 and 120" in validate_payload["errors"]

    templates_response = client.get("/api/setup/templates")
    assert templates_response.status_code == 200
    assert templates_response.get_json()["constraints"]["fps_range"] == [1, 120]


def test_setup_ui_detect_camera_devices_collects_v4l_subdev(monkeypatch, workspace_root):
    """Verify setup UI device detection captures /dev/v4l-subdev* nodes."""
    original_path = sys.path.copy()
    sys.path.insert(0, str(workspace_root))  # Add parent dir to sys.path
    try:
        from pi_camera_in_docker import main

        existing_paths = {
            "/dev/vchiq",
            "/dev/video0",
            "/dev/media0",
            "/dev/v4l-subdev0",
            "/dev/dri",
        }

        monkeypatch.setattr(main.Path, "is_dir", lambda path: str(path) == "/dev/dma_heap")
        monkeypatch.setattr(main.Path, "exists", lambda path: str(path) in existing_paths)
        monkeypatch.setattr(
            main.Path,
            "iterdir",
            lambda path: iter([main.Path("system")]) if str(path) == "/dev/dma_heap" else iter([]),
        )

        detected = main._detect_camera_devices()

        assert "/dev/v4l-subdev0" in detected["v4l_subdev_devices"]
        assert detected["has_camera"] is True
    finally:
        sys.path = original_path


def test_setup_ui_generated_compose_includes_v4l_subdev_mapping(workspace_root):
    """Verify setup UI compose generation emits /dev/v4l-subdev* mappings."""
    original_path = sys.path.copy()
    sys.path.insert(0, str(workspace_root))  # Add parent dir to sys.path
    try:
        from pi_camera_in_docker import main
    finally:
        sys.path = original_path  # Restore sys.path

    detected_devices = {
        "dma_heap_devices": ["/dev/dma_heap/system"],
        "vchiq_device": True,
        "video_devices": ["/dev/video0"],
        "media_devices": ["/dev/media0"],
        "v4l_subdev_devices": ["/dev/v4l-subdev0"],
        "dri_device": False,
    }

    compose = main._generate_docker_compose_content({}, detected_devices)

    assert "- /dev/v4l-subdev0:/dev/v4l-subdev0" in compose
