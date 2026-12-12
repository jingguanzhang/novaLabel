# OCR runtime and model files

The OCR frontend expects these files in this directory tree:

```text
weight/
├── det.onnx
├── rec.onnx
├── ppocrv6_dict.txt
└── runtime/
    ├── ort.webgpu.min.js   # optional; falls back to WASM
    ├── ort.wasm.min.js
    ├── ort-wasm.wasm
    ├── ort-wasm-simd.wasm  # include when shipped by the chosen ONNX Runtime Web build
    ├── zxing-reader.js
    └── zxing_reader.wasm
```

**The OCR source models and runtime files are not included in the provided source archive or current Google Drive upload.** This file is only a layout note; it is not a model. Add the intended PP-OCRv6 ONNX models, matching character dictionary, and compatible browser runtime files here before relying on OCR. The project and Actions packaging include the directory contents when they are present. Do not replace the models with empty placeholder files.

Before committing or publishing third-party model/runtime binaries, verify their source, version compatibility, and redistribution licenses. CI warns when no OCR payload is present; the normal editor build can still succeed, but OCR will report missing assets until they are supplied.
