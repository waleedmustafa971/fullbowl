"""Build a weight-only int8 DINOv2-small: MatMul weights stored as int8 (per-output-channel symmetric) and
dequantized as Cast(int8->float32) * per-column scale (exact IEEE ops, so every runtime rebuilds
bit-identical float weights; works at the model's opset 11); ALL arithmetic stays float32. Unlike dynamic quantization
(int8 activations, runtime-specific integer kernels), this gives the same numbers in onnxruntime (CPU) and
onnxruntime-web (WASM) up to float rounding, while keeping the download ~4x smaller than float32."""
import sys
import numpy as np, onnx
from onnx import helper, numpy_helper, TensorProto

src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
g = m.graph
inits = {i.name: i for i in g.initializer}
weights = {n.input[1] for n in g.node if n.op_type == "MatMul" and n.input[1] in inits}

new_nodes, n_q, bytes_before, bytes_after = [], 0, 0, 0
for name in weights:
    W = numpy_helper.to_array(inits[name]).astype(np.float32)
    if W.ndim != 2 or W.size < 4096:
        continue
    scale = np.abs(W).max(axis=0) / 127.0                     # one scale per output column
    scale[scale == 0] = 1.0
    q = np.clip(np.round(W / scale), -127, 127).astype(np.int8)
    g.initializer.remove(inits[name])
    g.initializer.extend([numpy_helper.from_array(q, name + "_q"),
                          numpy_helper.from_array(scale.astype(np.float32)[None, :], name + "_s")])
    new_nodes += [helper.make_node("Cast", [name + "_q"], [name + "_f"], to=TensorProto.FLOAT, name=name + "_cast"),
                  helper.make_node("Mul", [name + "_f", name + "_s"], [name], name=name + "_deq")]
    n_q += 1; bytes_before += W.nbytes; bytes_after += q.nbytes + scale.nbytes

# dequantization nodes first so the graph stays topologically sorted
nodes = list(g.node); del g.node[:]; g.node.extend(new_nodes + nodes)
onnx.checker.check_model(m)
onnx.save(m, dst)
print(f"quantized {n_q} MatMul weights: {bytes_before/2**20:.1f} MB -> {bytes_after/2**20:.1f} MB")
