"""OpenPet See-Through GPU Worker (FastAPI + uvicorn).

MIT License for OpenPet worker wrapper; integrates `shitagaki-lab/see-through`
(Apache-2.0) when running in `full` or `low-vram-rtx-8gb` mode, plus a
deterministic `mock` mode powered by Pillow for zero-GPU smoke testing.

No model weights or secrets are bundled in this file. Configure behavior via
environment variables:
  SEETHROUGH_API_TOKEN   Optional bearer token required on /health & /v1/decompose
  SEETHROUGH_MODE        "full" | "low-vram-rtx-8gb" | "mock" (default: "low-vram-rtx-8gb")
  SEETHROUGH_MODEL_ID    HuggingFace model ID or local weight directory
  SEETHROUGH_HOST        Bind host (default: "127.0.0.1")
  SEETHROUGH_PORT        Bind port (default: 8788)
  SEETHROUGH_RESOLUTION  Optional inference max side length (default: 768 low-vram, 1024 full)
  SEETHROUGH_PRELOAD     Set to "1" to preload model weights on startup
"""

from __future__ import annotations

import base64
import binascii
import hmac
import io
import os
import re
import threading
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional, Tuple

from fastapi import Depends, FastAPI, Header, HTTPException
from PIL import Image, ImageDraw
from pydantic import BaseModel, Field

MAX_IMAGE_BASE64_BYTES = 16_000_000
MAX_IMAGE_DIMENSION = 4096
MIN_LAYERS = 1
MAX_LAYERS = 32
DEFAULT_LAYERS = 23
VALID_MODES = ("full", "low-vram-rtx-8gb", "mock")

DEFAULT_MODEL_ID = "shitagaki-lab/see-through-v1"

ROLE_ORDER = [
    "back_hair",
    "tail",
    "leg_l",
    "leg_r",
    "body",
    "arm_l",
    "arm_r",
    "neck",
    "ear_l",
    "ear_r",
    "face",
    "eye_l",
    "eye_r",
    "pupil_l",
    "pupil_r",
    "brow_l",
    "brow_r",
    "mouth",
    "front_hair",
    "accessory",
]

_MODEL_LOCK = threading.Lock()
_CACHED_PIPELINE: Any = None
_CACHED_PIPELINE_MODE: Optional[str] = None


class DecomposeRequest(BaseModel):
    imageBase64: str = Field(..., min_length=1)
    maxLayers: Optional[int] = Field(default=DEFAULT_LAYERS)


def get_worker_mode() -> str:
    raw = os.environ.get("SEETHROUGH_MODE", "low-vram-rtx-8gb").strip().lower()
    if raw in VALID_MODES:
        return raw
    return "low-vram-rtx-8gb"


def get_expected_token() -> str:
    return os.environ.get("SEETHROUGH_API_TOKEN", "").strip()


def verify_bearer_token(authorization: Optional[str] = Header(default=None)) -> None:
    expected = get_expected_token()
    if not expected:
        return
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Malformed Authorization header")
    provided = token.strip().encode("utf-8")
    expected_bytes = expected.encode("utf-8")
    if not hmac.compare_digest(provided, expected_bytes):
        raise HTTPException(status_code=401, detail="Invalid bearer token")


def get_hardware_info() -> Dict[str, Any]:
    """Detect CUDA/MPS/CPU device and VRAM without failing if torch is absent."""
    try:
        import torch  # type: ignore
    except Exception:
        return {"device": "cpu", "vramMb": 0, "freeVramMb": 0}

    try:
        if torch.cuda.is_available():
            free_bytes, total_bytes = torch.cuda.mem_get_info(0)
            return {
                "device": "cuda",
                "vramMb": int(total_bytes // (1024 * 1024)),
                "freeVramMb": int(free_bytes // (1024 * 1024)),
            }
        mps_backend = getattr(torch.backends, "mps", None)
        if mps_backend is not None and mps_backend.is_available():
            return {"device": "mps", "vramMb": 0, "freeVramMb": 0}
    except Exception:
        pass
    return {"device": "cpu", "vramMb": 0, "freeVramMb": 0}


def get_model_status(mode: str) -> str:
    if mode == "mock":
        return "mock"
    if _CACHED_PIPELINE is not None and _CACHED_PIPELINE_MODE == mode:
        return "loaded"
    return "unloaded"


def clamp_max_layers(raw_max_layers: Optional[int]) -> int:
    if raw_max_layers is None:
        return DEFAULT_LAYERS
    return max(MIN_LAYERS, min(MAX_LAYERS, int(raw_max_layers)))


def decode_image_base64(image_base64: str) -> Image.Image:
    if not isinstance(image_base64, str) or not image_base64:
        raise HTTPException(status_code=400, detail="imageBase64 is required")
    if len(image_base64) > MAX_IMAGE_BASE64_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"imageBase64 exceeds limit of {MAX_IMAGE_BASE64_BYTES} bytes",
        )

    payload = image_base64.strip()
    if payload.startswith("data:"):
        _, _, payload = payload.partition(",")
    payload = re.sub(r"\s+", "", payload)

    try:
        raw_bytes = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload") from exc

    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty image payload")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            width, height = opened.size
            if width <= 0 or height <= 0:
                raise HTTPException(status_code=400, detail="Invalid image dimensions")
            if width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
                raise HTTPException(
                    status_code=413,
                    detail=f"Image dimensions exceed {MAX_IMAGE_DIMENSION}x{MAX_IMAGE_DIMENSION}",
                )
            return opened.convert("RGBA")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Unable to decode RGBA image") from exc


def classify_layer_role(raw_name: str = "") -> str:
    n = str(raw_name or "").lower()
    if re.search(r"back.?hair|hair.?back", n):
        return "back_hair"
    if re.search(r"front.?hair|bang|ahoge", n):
        return "front_hair"
    if "tail" in n:
        return "tail"
    if re.search(r"ear.*(l|left)|(l|left).*ear", n):
        return "ear_l"
    if re.search(r"ear.*(r|right)|(r|right).*ear", n):
        return "ear_r"
    if re.search(r"pupil.*(l|left)|(l|left).*pupil", n):
        return "pupil_l"
    if re.search(r"pupil.*(r|right)|(r|right).*pupil", n):
        return "pupil_r"
    if re.search(r"eye.*(l|left)|(l|left).*eye", n):
        return "eye_l"
    if re.search(r"eye.*(r|right)|(r|right).*eye", n):
        return "eye_r"
    if re.search(r"brow.*(l|left)", n):
        return "brow_l"
    if re.search(r"brow.*(r|right)", n):
        return "brow_r"
    if re.search(r"mouth|lip", n):
        return "mouth"
    if re.search(r"arm.*(l|left)|hand.*(l|left)", n):
        return "arm_l"
    if re.search(r"arm.*(r|right)|hand.*(r|right)", n):
        return "arm_r"
    if re.search(r"leg.*(l|left)|foot.*(l|left)", n):
        return "leg_l"
    if re.search(r"leg.*(r|right)|foot.*(r|right)", n):
        return "leg_r"
    if "neck" in n:
        return "neck"
    if re.search(r"face|skin_face", n):
        return "face"
    if "head" in n:
        return "head"
    if re.search(r"body|torso|cloth|outfit|coat|dress", n):
        return "body"
    return "accessory"


def encode_rgba_png_base64(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.convert("RGBA").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def crop_tight_layer(canvas_img: Image.Image) -> Tuple[int, int, int, int, Image.Image]:
    rgba = canvas_img.convert("RGBA")
    bbox = rgba.getbbox()
    if bbox is None:
        w, h = rgba.size
        return 0, 0, w, h, rgba
    x0, y0, x1, y1 = bbox
    cropped = rgba.crop((x0, y0, x1, y1))
    return int(x0), int(y0), int(x1 - x0), int(y1 - y0), cropped


def _estimate_landmarks_from_layers(
    canvas_w: int,
    canvas_h: int,
    layers: List[Dict[str, Any]],
) -> Dict[str, Dict[str, float]]:
    by_role: Dict[str, Dict[str, Any]] = {}
    for layer in layers:
        role = layer.get("role", "")
        if role and role not in by_role:
            by_role[role] = layer

    def center_of(role: str, fallback_x: float, fallback_y: float) -> Dict[str, float]:
        entry = by_role.get(role)
        if not entry:
            return {"x": round(fallback_x, 2), "y": round(fallback_y, 2)}
        cx = float(entry["x"]) + float(entry["width"]) * 0.5
        cy = float(entry["y"]) + float(entry["height"]) * 0.5
        return {"x": round(cx, 2), "y": round(cy, 2)}

    face_or_head = by_role.get("face") or by_role.get("head")
    if face_or_head:
        head_cx = float(face_or_head["x"]) + float(face_or_head["width"]) * 0.5
        head_cy = float(face_or_head["y"]) + float(face_or_head["height"]) * 0.5
        head_bottom = float(face_or_head["y"]) + float(face_or_head["height"])
    else:
        head_cx = canvas_w * 0.5
        head_cy = canvas_h * 0.34
        head_bottom = canvas_h * 0.48

    body_layer = by_role.get("body")
    torso_cx = float(body_layer["x"]) + float(body_layer["width"]) * 0.5 if body_layer else canvas_w * 0.5
    torso_cy = float(body_layer["y"]) + float(body_layer["height"]) * 0.5 if body_layer else canvas_h * 0.63
    pelvis_y = (float(body_layer["y"]) + float(body_layer["height"]) * 0.88) if body_layer else canvas_h * 0.72

    return {
        "headCenter": {"x": round(head_cx, 2), "y": round(head_cy, 2)},
        "eyeL": center_of("eye_l", canvas_w * 0.43, canvas_h * 0.33),
        "eyeR": center_of("eye_r", canvas_w * 0.57, canvas_h * 0.33),
        "mouth": center_of("mouth", head_cx, canvas_h * 0.42),
        "neck": center_of("neck", head_cx, head_bottom),
        "torsoCenter": {"x": round(torso_cx, 2), "y": round(torso_cy, 2)},
        "pelvis": {"x": round(torso_cx, 2), "y": round(pelvis_y, 2)},
    }


def _draw_mock_mascot_layers(canvas_w: int, canvas_h: int, max_layers: int) -> Dict[str, Any]:
    """Render deterministic depth-ordered transparent mascot layers with Pillow."""
    w = max(256, min(1024, canvas_w))
    h = max(256, min(1024, canvas_h))
    sx = w / 512.0
    sy = h / 512.0

    def box(x0: float, y0: float, x1: float, y1: float) -> Tuple[int, int, int, int]:
        return (int(round(x0 * sx)), int(round(y0 * sy)), int(round(x1 * sx)), int(round(y1 * sy)))

    def pt(x: float, y: float) -> Tuple[int, int]:
        return (int(round(x * sx)), int(round(y * sy)))

    specs: List[Tuple[str, str, int, Any]] = []

    def make_layer(layer_id: str, role: str, priority: int, draw_fn: Any) -> None:
        specs.append((layer_id, role, priority, draw_fn))

    def draw_back_hair(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(156, 84, 356, 336), fill=(92, 77, 125, 255))
        d.polygon([pt(170, 210), pt(154, 336), pt(358, 336), pt(342, 210)], fill=(79, 65, 108, 255))

    def draw_tail(d: ImageDraw.ImageDraw) -> None:
        d.polygon([pt(210, 354), pt(134, 376), pt(118, 316), pt(146, 304), pt(164, 344), pt(214, 336)], fill=(247, 178, 103, 255), outline=(109, 76, 61, 255))

    def draw_leg_l(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(212, 366, 244, 446), radius=max(4, int(12 * sx)), fill=(255, 229, 217, 255), outline=(109, 76, 61, 255), width=max(1, int(3 * sx)))
        d.ellipse(box(208, 434, 248, 456), fill=(61, 64, 91, 255))

    def draw_leg_r(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(268, 366, 300, 446), radius=max(4, int(12 * sx)), fill=(255, 229, 217, 255), outline=(109, 76, 61, 255), width=max(1, int(3 * sx)))
        d.ellipse(box(264, 434, 304, 456), fill=(61, 64, 91, 255))

    def draw_neck(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(240, 234, 272, 266), radius=max(2, int(6 * sx)), fill=(247, 214, 198, 255))

    def draw_body(d: ImageDraw.ImageDraw) -> None:
        d.polygon([pt(216, 248), pt(296, 248), pt(320, 376), pt(192, 376)], fill=(114, 158, 161, 255), outline=(61, 64, 91, 255))
        d.polygon([pt(256, 252), pt(236, 288), pt(276, 288)], fill=(244, 241, 222, 255))
        d.ellipse(box(248, 294, 264, 310), fill=(224, 122, 95, 255))

    def draw_arm_l(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(160, 254, 190, 344), radius=max(4, int(12 * sx)), fill=(114, 158, 161, 255), outline=(61, 64, 91, 255), width=max(1, int(3 * sx)))
        d.ellipse(box(162, 334, 188, 358), fill=(255, 229, 217, 255))

    def draw_arm_r(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(322, 254, 352, 344), radius=max(4, int(12 * sx)), fill=(114, 158, 161, 255), outline=(61, 64, 91, 255), width=max(1, int(3 * sx)))
        d.ellipse(box(324, 334, 350, 358), fill=(255, 229, 217, 255))

    def draw_ear_l(d: ImageDraw.ImageDraw) -> None:
        d.polygon([pt(170, 128), pt(182, 72), pt(216, 108)], fill=(247, 178, 103, 255), outline=(109, 76, 61, 255))
        d.polygon([pt(178, 120), pt(185, 86), pt(206, 108)], fill=(244, 162, 97, 255))

    def draw_ear_r(d: ImageDraw.ImageDraw) -> None:
        d.polygon([pt(342, 128), pt(330, 72), pt(296, 108)], fill=(247, 178, 103, 255), outline=(109, 76, 61, 255))
        d.polygon([pt(334, 120), pt(327, 86), pt(306, 108)], fill=(244, 162, 97, 255))

    def draw_face(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(180, 104, 332, 246), fill=(255, 229, 217, 255), outline=(109, 76, 61, 255), width=max(1, int(4 * sx)))
        d.ellipse(box(198, 186, 226, 200), fill=(242, 132, 130, 130))
        d.ellipse(box(286, 186, 314, 200), fill=(242, 132, 130, 130))

    def draw_eye_l(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(202, 154, 238, 184), fill=(255, 255, 255, 255), outline=(61, 64, 91, 255), width=max(1, int(3 * sx)))

    def draw_eye_r(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(274, 154, 310, 184), fill=(255, 255, 255, 255), outline=(61, 64, 91, 255), width=max(1, int(3 * sx)))

    def draw_pupil_l(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(211, 159, 231, 179), fill=(61, 64, 91, 255))
        d.ellipse(box(219, 162, 226, 169), fill=(255, 255, 255, 255))

    def draw_pupil_r(d: ImageDraw.ImageDraw) -> None:
        d.ellipse(box(281, 159, 301, 179), fill=(61, 64, 91, 255))
        d.ellipse(box(289, 162, 296, 169), fill=(255, 255, 255, 255))

    def draw_brow_l(d: ImageDraw.ImageDraw) -> None:
        d.arc(box(200, 138, 240, 154), start=190, end=350, fill=(61, 64, 91, 255), width=max(2, int(3 * sx)))

    def draw_brow_r(d: ImageDraw.ImageDraw) -> None:
        d.arc(box(272, 138, 312, 154), start=190, end=350, fill=(61, 64, 91, 255), width=max(2, int(3 * sx)))

    def draw_mouth(d: ImageDraw.ImageDraw) -> None:
        d.arc(box(240, 202, 272, 224), start=15, end=165, fill=(224, 122, 95, 255), width=max(2, int(4 * sx)))

    def draw_front_hair(d: ImageDraw.ImageDraw) -> None:
        d.polygon(
            [pt(174, 156), pt(186, 94), pt(256, 86), pt(326, 94), pt(338, 156), pt(312, 124), pt(288, 152), pt(256, 118), pt(224, 152), pt(200, 124)],
            fill=(109, 89, 122, 255),
            outline=(61, 64, 91, 255),
        )

    def draw_collar_accessory(d: ImageDraw.ImageDraw) -> None:
        d.polygon([pt(232, 248), pt(256, 266), pt(280, 248), pt(256, 258)], fill=(224, 122, 95, 255))

    def draw_hairpin_accessory(d: ImageDraw.ImageDraw) -> None:
        d.rounded_rectangle(box(294, 110, 322, 122), radius=max(2, int(4 * sx)), fill=(247, 178, 103, 255))

    make_layer("back_hair", "back_hair", 2, draw_back_hair)
    make_layer("tail", "tail", 3, draw_tail)
    make_layer("leg_l", "leg_l", 3, draw_leg_l)
    make_layer("leg_r", "leg_r", 3, draw_leg_r)
    make_layer("neck", "neck", 4, draw_neck)
    make_layer("body", "body", 1, draw_body)
    make_layer("arm_l", "arm_l", 2, draw_arm_l)
    make_layer("arm_r", "arm_r", 2, draw_arm_r)
    make_layer("ear_l", "ear_l", 3, draw_ear_l)
    make_layer("ear_r", "ear_r", 3, draw_ear_r)
    make_layer("face", "face", 1, draw_face)
    make_layer("eye_l", "eye_l", 1, draw_eye_l)
    make_layer("eye_r", "eye_r", 1, draw_eye_r)
    make_layer("pupil_l", "pupil_l", 2, draw_pupil_l)
    make_layer("pupil_r", "pupil_r", 2, draw_pupil_r)
    make_layer("brow_l", "brow_l", 4, draw_brow_l)
    make_layer("brow_r", "brow_r", 4, draw_brow_r)
    make_layer("mouth", "mouth", 1, draw_mouth)
    make_layer("front_hair", "front_hair", 2, draw_front_hair)
    make_layer("collar_ribbon", "accessory", 5, draw_collar_accessory)
    make_layer("hairpin", "accessory", 5, draw_hairpin_accessory)

    if max_layers < len(specs):
        # Preserve z-order while keeping highest-priority semantic parts first.
        indexed = list(enumerate(specs))
        chosen_indices = {
            idx for idx, _ in sorted(indexed, key=lambda item: (item[1][2], item[0]))[:max_layers]
        }
        selected = [spec for idx, spec in indexed if idx in chosen_indices]
    else:
        selected = specs[:max_layers]

    layers: List[Dict[str, Any]] = []
    for z_idx, (layer_id, role, _prio, draw_fn) in enumerate(selected):
        layer_img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(layer_img)
        draw_fn(draw)
        lx, ly, lw, lh, cropped = crop_tight_layer(layer_img)
        layers.append(
            {
                "id": layer_id,
                "name": layer_id,
                "role": role,
                "x": lx,
                "y": ly,
                "width": lw,
                "height": lh,
                "zIndex": z_idx,
                "opacity": 1.0,
                "visible": True,
                "pngBase64": encode_rgba_png_base64(cropped),
            }
        )

    return {
        "canvas": {"width": w, "height": h},
        "landmarks": _estimate_landmarks_from_layers(w, h, layers),
        "layers": layers,
    }


def _load_see_through_pipeline(mode: str) -> Any:
    global _CACHED_PIPELINE, _CACHED_PIPELINE_MODE

    with _MODEL_LOCK:
        if _CACHED_PIPELINE is not None and _CACHED_PIPELINE_MODE == mode:
            return _CACHED_PIPELINE

        try:
            import torch  # type: ignore
        except ImportError as exc:
            raise RuntimeError("PyTorch is required for non-mock See-through mode") from exc

        model_id = os.environ.get("SEETHROUGH_MODEL_ID", DEFAULT_MODEL_ID).strip() or DEFAULT_MODEL_ID
        dtype = torch.float16 if (mode == "low-vram-rtx-8gb" or torch.cuda.is_available()) else torch.float32

        pipeline_cls = None
        try:
            from see_through import SeeThroughPipeline  # type: ignore

            pipeline_cls = SeeThroughPipeline
        except ImportError:
            try:
                from diffusers import DiffusionPipeline  # type: ignore

                pipeline_cls = DiffusionPipeline
            except ImportError as exc:
                raise RuntimeError(
                    "Neither `see_through` (shitagaki-lab/see-through) nor `diffusers` is installed"
                ) from exc

        pipe = pipeline_cls.from_pretrained(model_id, torch_dtype=dtype)

        if mode == "low-vram-rtx-8gb":
            if hasattr(pipe, "enable_sequential_cpu_offload"):
                pipe.enable_sequential_cpu_offload()
            if hasattr(pipe, "enable_attention_slicing"):
                pipe.enable_attention_slicing("auto")
            if hasattr(pipe, "enable_vae_slicing"):
                pipe.enable_vae_slicing()
        else:
            if torch.cuda.is_available():
                pipe = pipe.to("cuda")
            elif getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
                pipe = pipe.to("mps")

        _CACHED_PIPELINE = pipe
        _CACHED_PIPELINE_MODE = mode
        return pipe


def _extract_pipeline_layers(raw_output: Any, canvas_w: int, canvas_h: int, max_layers: int) -> List[Dict[str, Any]]:
    raw_layers = None
    if isinstance(raw_output, dict):
        raw_layers = raw_output.get("layers")
    elif hasattr(raw_output, "layers"):
        raw_layers = getattr(raw_output, "layers")
    elif isinstance(raw_output, (list, tuple)):
        raw_layers = list(raw_output)

    if not raw_layers:
        raise RuntimeError("See-through pipeline returned no decomposed layers")

    normalized: List[Dict[str, Any]] = []
    for idx, entry in enumerate(raw_layers[:max_layers]):
        if isinstance(entry, Image.Image):
            raw_id = f"layer_{idx}"
            raw_name = raw_id
            pil_img = entry.convert("RGBA")
            opacity = 1.0
            visible = True
            explicit_box = None
        elif isinstance(entry, dict):
            raw_id = str(entry.get("id") or entry.get("name") or f"layer_{idx}")
            raw_name = str(entry.get("name") or raw_id)
            pil_img = entry.get("image")
            if pil_img is None and isinstance(entry.get("pngBase64"), str):
                pil_img = Image.open(io.BytesIO(base64.b64decode(entry["pngBase64"]))).convert("RGBA")
            if not isinstance(pil_img, Image.Image):
                continue
            opacity = float(entry.get("opacity", 1.0))
            visible = bool(entry.get("visible", True))
            explicit_box = (
                int(entry["x"]),
                int(entry["y"]),
                int(entry["width"]),
                int(entry["height"]),
            ) if all(k in entry for k in ("x", "y", "width", "height")) else None
        else:
            raw_id = str(getattr(entry, "id", None) or getattr(entry, "name", None) or f"layer_{idx}")
            raw_name = str(getattr(entry, "name", raw_id))
            pil_img = getattr(entry, "image", None)
            if not isinstance(pil_img, Image.Image):
                continue
            opacity = float(getattr(entry, "opacity", 1.0))
            visible = bool(getattr(entry, "visible", True))
            explicit_box = None

        safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw_id) or f"layer_{idx}"
        if explicit_box is not None:
            lx, ly, lw, lh = explicit_box
            cropped = pil_img.convert("RGBA")
        else:
            if pil_img.size != (canvas_w, canvas_h):
                pil_img = pil_img.resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
            lx, ly, lw, lh, cropped = crop_tight_layer(pil_img)

        normalized.append(
            {
                "id": safe_id,
                "name": raw_name,
                "role": classify_layer_role(raw_name),
                "x": lx,
                "y": ly,
                "width": lw,
                "height": lh,
                "zIndex": len(normalized),
                "opacity": opacity,
                "visible": visible,
                "pngBase64": encode_rgba_png_base64(cropped),
            }
        )

    if not normalized:
        raise RuntimeError("See-through pipeline produced zero valid RGBA layers")
    return normalized


def _run_see_through_inference(image: Image.Image, max_layers: int, mode: str) -> Dict[str, Any]:
    import torch  # type: ignore

    pipe = _load_see_through_pipeline(mode)
    orig_w, orig_h = image.size
    default_res = 768 if mode == "low-vram-rtx-8gb" else 1024
    max_side = int(os.environ.get("SEETHROUGH_RESOLUTION", str(default_res)))
    scale = min(1.0, max_side / max(orig_w, orig_h))
    proc_w = max(64, int(round(orig_w * scale / 8.0)) * 8)
    proc_h = max(64, int(round(orig_h * scale / 8.0)) * 8)
    proc_img = image.resize((proc_w, proc_h), Image.Resampling.LANCZOS) if (proc_w, proc_h) != (orig_w, orig_h) else image

    with torch.inference_mode():
        raw_output = pipe(image=proc_img, max_layers=max_layers)

    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    layers = _extract_pipeline_layers(raw_output, proc_w, proc_h, max_layers)
    return {
        "canvas": {"width": proc_w, "height": proc_h},
        "landmarks": _estimate_landmarks_from_layers(proc_w, proc_h, layers),
        "layers": layers,
    }


def decompose_pil_image(image: Image.Image, max_layers: int = DEFAULT_LAYERS) -> Dict[str, Any]:
    mode = get_worker_mode()
    clamped = clamp_max_layers(max_layers)
    if mode == "mock":
        return _draw_mock_mascot_layers(image.size[0], image.size[1], clamped)
    return _run_see_through_inference(image, clamped, mode)


def process_decompose_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
    req = DecomposeRequest.model_validate(payload)
    image = decode_image_base64(req.imageBase64)
    return decompose_pil_image(image, clamp_max_layers(req.maxLayers))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    mode = get_worker_mode()
    if mode != "mock" and os.environ.get("SEETHROUGH_PRELOAD", "0").strip() == "1":
        _load_see_through_pipeline(mode)
    yield


app = FastAPI(
    title="OpenPet See-Through GPU Worker",
    version="1.0.0",
    lifespan=lifespan,
)


@app.get("/health", dependencies=[Depends(verify_bearer_token)])
def health() -> Dict[str, Any]:
    mode = get_worker_mode()
    hw = get_hardware_info()
    return {
        "ok": True,
        "engine": "see-through",
        "device": hw["device"],
        "vramMb": hw["vramMb"],
        "freeVramMb": hw["freeVramMb"],
        "mode": mode,
        "modelStatus": get_model_status(mode),
    }


@app.post("/v1/decompose", dependencies=[Depends(verify_bearer_token)])
def decompose(req: DecomposeRequest) -> Dict[str, Any]:
    image = decode_image_base64(req.imageBase64)
    return decompose_pil_image(image, clamp_max_layers(req.maxLayers))


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("SEETHROUGH_HOST", "127.0.0.1").strip() or "127.0.0.1"
    port = int(os.environ.get("SEETHROUGH_PORT", "8788"))
    uvicorn.run(app, host=host, port=port, log_level="info")
