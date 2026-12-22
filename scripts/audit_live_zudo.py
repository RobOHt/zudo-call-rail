"""Read-only public CLI auditor for live zudo.work endpoints.

Performs polite HTTP GET requests only (never mutates state or submits forms):
  - https://status.zudo.work/status.json
  - https://zudo.work/audio/testimonial3.mp3
  - https://zudo.work/audio/ANNAautho.wav
  - https://zudo.work/ (copy quality checks: "live like", inverted quote "”For AI")

Usage:
  python scripts/audit_live_zudo.py
  python scripts/audit_live_zudo.py --check-audio
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from typing import Any

USER_AGENT = "zudo-call-rail-auditor/1.0 (+read-only public audit)"
TIMEOUT_S = 20

STATUS_URL = "https://status.zudo.work/status.json"
HOMEPAGE_URL = "https://zudo.work/"
AUDIO_URLS = {
    "testimonial3.mp3": "https://zudo.work/audio/testimonial3.mp3",
    "ANNAautho.wav": "https://zudo.work/audio/ANNAautho.wav",
}


def _http_get(
    url: str,
    headers: dict[str, str] | None = None,
    timeout: int = TIMEOUT_S,
) -> tuple[int | None, dict[str, str], bytes, float, str | None]:
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, resp_headers, body, elapsed_ms, None
    except urllib.error.HTTPError as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        resp_headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        return exc.code, resp_headers, b"", elapsed_ms, f"HTTPError {exc.code}: {exc.reason}"
    except Exception as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return None, {}, b"", elapsed_ms, str(exc)


def _audit_status_endpoint() -> dict[str, Any]:
    status_code, headers, body, latency_ms, error = _http_get(
        STATUS_URL, headers={"Accept": "application/json"}
    )
    result: dict[str, Any] = {
        "url": STATUS_URL,
        "http_status": status_code,
        "latency_ms": latency_ms,
        "content_type": headers.get("content-type"),
        "last_modified": headers.get("last-modified"),
        "error": error,
    }
    if error is None and body:
        try:
            payload = json.loads(body.decode("utf-8", errors="replace"))
            result["parsed_json"] = True
            if isinstance(payload, dict):
                result["top_level_keys"] = sorted(payload.keys())
                result["overall_status"] = (
                    payload.get("current") or payload.get("status") or payload.get("overall")
                )
                if "lastCheckAt" in payload:
                    result["last_check_at"] = payload["lastCheckAt"]
                elif "updated_at" in payload:
                    result["updated_at"] = payload["updated_at"]
                elif "timestamp" in payload:
                    result["timestamp"] = payload["timestamp"]
                if "checkEveryMinutes" in payload:
                    result["check_every_minutes"] = payload["checkEveryMinutes"]
                if isinstance(payload.get("days"), list):
                    result["days_tracked"] = len(payload["days"])
                if isinstance(payload.get("services"), list):
                    result["service_count"] = len(payload["services"])
                elif isinstance(payload.get("components"), list):
                    result["component_count"] = len(payload["components"])
            else:
                result["payload_type"] = type(payload).__name__
        except json.JSONDecodeError as exc:
            result["parsed_json"] = False
            result["json_error"] = str(exc)
    return result


def _measure_audio_with_ffmpeg(raw_bytes: bytes, suffix: str) -> dict[str, Any]:
    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        return {"ffmpeg_available": False, "note": "ffmpeg not found on PATH"}

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(raw_bytes)
            tmp_path = tmp.name

        proc = subprocess.run(
            [
                ffmpeg_path,
                "-hide_banner",
                "-i",
                tmp_path,
                "-af",
                "silencedetect=noise=-35dB:d=0.5",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        stderr = proc.stderr or ""

        duration_s: float | None = None
        dur_match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
        if dur_match:
            h, m, s = int(dur_match.group(1)), int(dur_match.group(2)), float(dur_match.group(3))
            duration_s = round(h * 3600 + m * 60 + s, 2)

        starts = [float(x) for x in re.findall(r"silence_start:\s*([0-9.]+)", stderr)]
        ends = [float(x) for x in re.findall(r"silence_end:\s*([0-9.]+)", stderr)]
        durs = [float(x) for x in re.findall(r"silence_duration:\s*([0-9.]+)", stderr)]

        leading_silence_s = 0.0
        longest_mid_pause_s = 0.0
        for idx, dur in enumerate(durs):
            start_t = starts[idx] if idx < len(starts) else None
            end_t = ends[idx] if idx < len(ends) else None
            if start_t is not None and start_t <= 0.25:
                leading_silence_s = max(leading_silence_s, round(dur, 2))
            elif duration_s is None or (end_t is not None and end_t < duration_s - 0.5):
                longest_mid_pause_s = max(longest_mid_pause_s, round(dur, 2))

        return {
            "ffmpeg_available": True,
            "duration_s": duration_s,
            "leading_silence_s": leading_silence_s,
            "longest_mid_pause_s": longest_mid_pause_s,
            "leading_silence_defect": leading_silence_s > 1.5,
            "excessive_dead_air_pause": longest_mid_pause_s > 4.0,
        }
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _parse_total_size(headers: dict[str, str], body_len: int) -> int | None:
    content_range = headers.get("content-range")
    if content_range:
        m = re.search(r"/(\d+)$", content_range.strip())
        if m:
            return int(m.group(1))
    content_length = headers.get("content-length")
    if content_length and content_length.isdigit():
        return int(content_length)
    return body_len if body_len > 0 else None


def _audit_audio_endpoint(name: str, url: str, check_audio: bool) -> dict[str, Any]:
    # Always HTTP GET only: use a 1-byte Range GET for fast metadata-only inspection,
    # or full GET when --check-audio is enabled for ffmpeg silence analysis.
    req_headers = None if check_audio else {"Range": "bytes=0-0"}
    status_code, headers, body, latency_ms, error = _http_get(url, headers=req_headers)
    size_bytes = _parse_total_size(headers, len(body))

    entry: dict[str, Any] = {
        "file": name,
        "url": url,
        "http_status": status_code,
        "latency_ms": latency_ms,
        "size_bytes": size_bytes,
        "content_type": headers.get("content-type"),
        "last_modified": headers.get("last-modified"),
        "etag": headers.get("etag"),
        "error": error,
    }
    if check_audio and error is None and body:
        suffix = os.path.splitext(name)[1] or ".bin"
        entry["audio_analysis"] = _measure_audio_with_ffmpeg(body, suffix)
    return entry


def _extract_snippet(text: str, idx: int, radius: int = 45) -> str:
    start = max(0, idx - radius)
    end = min(len(text), idx + radius)
    return re.sub(r"\s+", " ", text[start:end]).strip()


def _audit_homepage() -> dict[str, Any]:
    status_code, headers, body, latency_ms, error = _http_get(
        HOMEPAGE_URL, headers={"Accept": "text/html,application/xhtml+xml"}
    )
    entry: dict[str, Any] = {
        "url": HOMEPAGE_URL,
        "http_status": status_code,
        "latency_ms": latency_ms,
        "size_bytes": len(body),
        "last_modified": headers.get("last-modified"),
        "error": error,
        "copy_checks": {},
    }
    if error is None and body:
        html = body.decode("utf-8", errors="replace")

        live_like_matches = [m.start() for m in re.finditer(r"live like", html, re.IGNORECASE)]
        inverted_quote_token = "\u201dFor AI"
        inverted_quote_matches = [
            m.start() for m in re.finditer(re.escape(inverted_quote_token), html)
        ]

        entry["copy_checks"] = {
            "live_like_typo": {
                "needle": "live like",
                "found": len(live_like_matches) > 0,
                "count": len(live_like_matches),
                "snippets": [_extract_snippet(html, i) for i in live_like_matches[:3]],
            },
            "inverted_quote_for_ai": {
                "needle": inverted_quote_token,
                "found": len(inverted_quote_matches) > 0,
                "count": len(inverted_quote_matches),
                "snippets": [_extract_snippet(html, i) for i in inverted_quote_matches[:3]],
            },
        }
    return entry


def run_audit(check_audio: bool = False) -> dict[str, Any]:
    return {
        "auditor": "zudo-call-rail-live-auditor",
        "mode": "read_only_http_get",
        "audited_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "check_audio_requested": check_audio,
        "ffmpeg_available": shutil.which("ffmpeg") is not None,
        "status_endpoint": _audit_status_endpoint(),
        "audio_assets": [
            _audit_audio_endpoint(name, url, check_audio=check_audio)
            for name, url in AUDIO_URLS.items()
        ],
        "homepage": _audit_homepage(),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only public health, media, and copy auditor for live zudo.work."
    )
    parser.add_argument(
        "--check-audio",
        action="store_true",
        help="Download audio assets and run local ffmpeg silencedetect if available.",
    )
    args = parser.parse_args(argv)
    report = run_audit(check_audio=args.check_audio)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
