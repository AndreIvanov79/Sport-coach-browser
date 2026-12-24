# Third-party components

- MediaPipe Tasks Vision 0.10.32: Google, Apache-2.0, as declared in its package metadata. The upstream license is included in licenses/mediapipe-Apache-2.0.txt.
- Pose Landmarker Lite float16 v1: Google MediaPipe pretrained model. Original source URL and exact SHA-256 are in assets-lock.json. See the provider's model information and terms before redistribution.
- Boxing Coach (the close look at the guard) and the test page /pose-lab/: ONNX Runtime Web 1.23.2, Microsoft, MIT; RTMPose-s (body7, 256x192), OpenMMLab MMPose, Apache-2.0. Source URL and SHA-256 are in scripts/rtmpose.mjs.
- Vite: MIT. TypeScript: Apache-2.0. Playwright: Apache-2.0. These are build/test dependencies.
- UI, icons and diagrams are created in code; no external fonts or remote visual assets.

Primary references:

- https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js
- https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/index
- https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background

The app stores no sample videos in distributable bundles.
