"""Browser-parity image embeddings.

The browser runs the *same* ONNX files with the *same* preprocessing (ported line-for-line to
web/src/lib/preprocess.ts), so notebook metrics describe exactly what users get.

Preprocessing (deliberately simple so JS can match it):
  1. decode + apply EXIF orientation (browsers do this by default)
  2. center square crop at original resolution
  3. exact area-average resize to SIZE x SIZE (separable box filter with fractional coverage)
  4. scale to [0,1], normalize with the model's mean/std, NCHW float32
"""
from __future__ import annotations

import os
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps

SIZE = 224


@dataclass(frozen=True)
class Backbone:
    key: str
    repo: str
    file: str
    mean: tuple[float, float, float]
    std: tuple[float, float, float]
    pooling: str  # "image_embeds" | "pooler_output" | "cls_mean"


CLIP_MEAN, CLIP_STD = (0.48145466, 0.4578275, 0.40821073), (0.26862954, 0.26130258, 0.27577711)
IMNET_MEAN, IMNET_STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
HALF = (0.5, 0.5, 0.5)

BACKBONES = {
    "clip_b32_fp32": Backbone("clip_b32_fp32", "Xenova/clip-vit-base-patch32", "onnx/vision_model.onnx", CLIP_MEAN, CLIP_STD, "image_embeds"),
    "clip_b32_q8": Backbone("clip_b32_q8", "Xenova/clip-vit-base-patch32", "onnx/vision_model_quantized.onnx", CLIP_MEAN, CLIP_STD, "image_embeds"),
    "clip_b32_q4": Backbone("clip_b32_q4", "Xenova/clip-vit-base-patch32", "onnx/vision_model_q4.onnx", CLIP_MEAN, CLIP_STD, "image_embeds"),
    "dinov2s_q8": Backbone("dinov2s_q8", "Xenova/dinov2-small", "onnx/model_quantized.onnx", IMNET_MEAN, IMNET_STD, "cls_mean"),
    "dinov2s_q4": Backbone("dinov2s_q4", "Xenova/dinov2-small", "onnx/model_q4.onnx", IMNET_MEAN, IMNET_STD, "cls_mean"),
    # Deployed: weight-only int8 built from the fp32 export by tools/make_weight_only_int8.py. All arithmetic is
    # float32, so onnxruntime (CPU) and onnxruntime-web (WASM) agree to float rounding (dynamic int8 does not).
    "dinov2s_w8": Backbone("dinov2s_w8", "Xenova/dinov2-small", "onnx/model.onnx", IMNET_MEAN, IMNET_STD, "cls_mean"),
    "siglip_b16_q8": Backbone("siglip_b16_q8", "Xenova/siglip-base-patch16-224", "onnx/vision_model_quantized.onnx", HALF, HALF, "pooler_output"),
}


def _area_weights(n_in: int, n_out: int) -> np.ndarray:
    """Matrix W (n_out x n_in): exact fractional-coverage box filter. Mirrored in preprocess.ts."""
    W = np.zeros((n_out, n_in), dtype=np.float64)
    scale = n_in / n_out
    for o in range(n_out):
        lo, hi = o * scale, (o + 1) * scale
        i0, i1 = int(np.floor(lo)), min(int(np.ceil(hi)), n_in)
        for i in range(i0, i1):
            W[o, i] = min(hi, i + 1) - max(lo, i)
        W[o] /= scale
    return W


_W_CACHE: dict[tuple[int, int], np.ndarray] = {}


def _w(n_in: int, n_out: int) -> np.ndarray:
    k = (n_in, n_out)
    if k not in _W_CACHE:
        _W_CACHE[k] = _area_weights(n_in, n_out)
    return _W_CACHE[k]


def load_square(path: str, size: int = SIZE) -> np.ndarray:
    """Returns HxWx3 float64 in [0,255] after EXIF fix, center square crop, area resize."""
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        a = np.asarray(im, dtype=np.float64)
    h, w, _ = a.shape
    s = min(h, w)
    top, left = (h - s) // 2, (w - s) // 2
    a = a[top:top + s, left:left + s]
    W = _w(s, size)
    # separable: rows then cols, as BLAS matmuls (same math as the einsum form, ~100x faster)
    a = (W @ a.reshape(s, s * 3)).reshape(size, s, 3)          # rows
    a = np.tensordot(a, W, axes=([1], [1])).transpose(0, 2, 1)  # cols -> (size, size, 3)
    return np.ascontiguousarray(a)


def to_tensor(sq: np.ndarray, bb: Backbone) -> np.ndarray:
    x = (sq / 255.0 - np.array(bb.mean)) / np.array(bb.std)
    return x.transpose(2, 0, 1).astype(np.float32)


def model_path(bb: Backbone, cache_dir: str) -> str:
    from huggingface_hub import hf_hub_download
    src = hf_hub_download(bb.repo, bb.file, cache_dir=cache_dir)
    if bb.key != "dinov2s_w8":
        return src
    dst = os.path.join(cache_dir, "dinov2s_w8.onnx")  # derived deterministically from the fp32 file
    if not os.path.exists(dst):
        import subprocess, sys
        tool = os.path.join(os.path.dirname(__file__), "..", "..", "tools", "make_weight_only_int8.py")
        subprocess.run([sys.executable, tool, src, dst], check=True)
    return dst


def session(bb: Backbone, cache_dir: str):
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = os.cpu_count() or 4
    # CPU by default (the published numbers). FULLBOWL_EMBED_GPU=1 uses CUDA when onnxruntime-gpu is installed
    # (the Kaggle notebook): float rounding then differs slightly, so results match within tolerance, not exactly.
    providers = ["CPUExecutionProvider"]
    if os.environ.get("FULLBOWL_EMBED_GPU") == "1" and "CUDAExecutionProvider" in ort.get_available_providers():
        providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ort.InferenceSession(model_path(bb, cache_dir), so, providers=providers)


def pool(outputs: dict[str, np.ndarray], bb: Backbone) -> np.ndarray:
    if bb.pooling == "image_embeds":
        return outputs["image_embeds"]
    if bb.pooling == "pooler_output":
        return outputs["pooler_output"]
    h = outputs["last_hidden_state"]  # (B, 1+N, D): CLS + patch tokens
    return np.concatenate([h[:, 0], h[:, 1:].mean(axis=1)], axis=1)


def embed_paths(paths: list[str], bb: Backbone, cache_dir: str, batch: int = 32, log_every: int = 1000) -> np.ndarray:
    import time
    sess = session(bb, cache_dir)
    input_name = sess.get_inputs()[0].name
    out_names = [o.name for o in sess.get_outputs()]
    from concurrent.futures import ThreadPoolExecutor
    pool_ex = ThreadPoolExecutor(max_workers=6)  # PIL decode + BLAS release the GIL
    feats, t0 = [], time.time()
    for i in range(0, len(paths), batch):
        xb = np.stack(list(pool_ex.map(lambda p: to_tensor(load_square(p), bb), paths[i:i + batch])))
        outs = dict(zip(out_names, sess.run(None, {input_name: xb})))
        feats.append(pool(outs, bb).astype(np.float32))
        if log_every and (i // batch) % max(1, log_every // batch) == 0:
            print(f"  {bb.key}: {i + len(xb)}/{len(paths)} images, {time.time() - t0:.0f}s", flush=True)
    return np.concatenate(feats)
