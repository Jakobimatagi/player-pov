# Vision models

Models the coach's browser runs on film (issue #101). Each must allow commercial use.

| Model      | File              | Input | Size    | Licence    | Source                                                                                               |
| ---------- | ----------------- | ----- | ------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| YOLOX-S    | `yolox_s.onnx`    | 640²  | 35.9 MB | Apache-2.0 | [Megvii YOLOX release 0.1.1rc0](https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0) |
| YOLOX-Nano | `yolox_nano.onnx` | 416²  | 3.7 MB  | Apache-2.0 | [Megvii YOLOX release 0.1.1rc0](https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0) |

YOLOX-S is the default. Players on all-22 and sideline film are small, and at 416² Nano shrinks a 40 px player to about 13 px. Nano is there to compare speed against.

Both are the official COCO-trained ONNX exports from the YOLOX authors. The code and weights are Apache-2.0 ([LICENSE](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/LICENSE)). The models were trained on COCO, whose annotations are CC BY 4.0. Ultralytics YOLOv5/v8/v11 were ruled out because they are AGPL-3.0, and YOLOv6, v7 and v9 because they are GPL-3.0.

## Hosting

The weights are not committed. `npm run fetch-model` downloads `yolox_s.onnx` into `public/models/` (git-ignored), and Vite serves it at `/models/yolox_s.onnx`. Pass a file name to fetch another model. The script refuses a download whose size doesn't match `src/vision/models.json`. The SHA-256 is not pinned yet. The first person to fetch a model should check the source and run `node scripts/fetch-model.mjs yolox_s.onnx --pin`, which writes the hash into `models.json`, and then commit it. After that, the script and the browser both reject any other file.

The worker keeps the model in Cache Storage (`vision-models-v1`) after the first load, and every copy is checked against `models.json` before use. If the file is missing from the server, the SPA rewrite returns `index.html`, and the worker reports that the model is not hosted.

## Input contract

YOLOX from 0.1.1rc0 takes BGR 0–255 with no mean or std, letterboxed at the top-left with grey 114. Its exported head is not decoded, so `decodeYolox` in `src/vision/postprocess.ts` applies the grid and stride. Class 0 is person.
