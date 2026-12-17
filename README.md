# Focalis — Bokeh Studio

Focalis is an offline Android photo editor built with Capacitor 7, WebGL 2 and ONNX Runtime. The package remains `studio.customdepth.engine`. The native runtime requires Android 7.0 (API 24) or newer and a current WebView. Use Android 10 or later for direct gallery saves.

## Edit a photo

1. Choose a photo. Two independent quantized networks, Depth Anything V2 Small and Depth Anything Small, produce relative inverse-depth estimates. The editor aligns their percentile ranges and computes an agreement score. A second-model failure leaves single-model depth available with zero agreement.
2. Tap to focus. In Lens, use extra planes, aperture, focal length, custom polygon blades, rotation, swirl, highlight bloom and chromatic aberration. Focus distance calibrates an approximate thin lens using a 36 mm sensor width and one diopter per unit of relative depth. Focus tolerance, foreground and background multipliers are creative controls.
3. In Depth, inspect the depth map or confidence. Red shows disagreement and turquoise shows agreement. Both models can make the same mistake. Fine detail runs a magnified crop when you tap a small subject, then aligns the crop to the main depth map. Hair & portrait uses MODNet with colour-guided alpha refinement.
4. Edit offers depth and protection brushes, a blur brush, an edge-snapping protection lasso and a connected object selector using colour and depth. Trace glass to estimate a partial matte. Set the opacity before drawing. The editor keeps bright reflections sharper and can use a reconstructed background to estimate reflected light. A clean, transparent surface may need hand correction.
5. Protect the foreground and choose Rebuild background to generate a hidden background with MI-GAN. View background shows its estimate. Rebuild after changing the subject mask. Generated detail can differ from the actual scene. Hide or remove an existing background layer to use an earlier one.
6. Pinch, pan or press the zoom controls. Zoom far enough for the editor to load original pixels. The smallest brush covers one original pixel at a time. Compare uses a draggable divider. Layers preserve the source and can be reordered, hidden, deleted and faded. Undo and redo retain up to 60 changes to lens settings, focus and layers.
7. Save from Projects or Layers. IndexedDB stores the original file, depth, agreement, settings, current layer stack and undo/redo history, including any recently deleted layers still in the history. App data deletion or uninstallation removes local projects.
8. Export uses overlapping tiles, global lens coordinates and cropped interiors. PNG on Android uses region decoding and a streaming encoder. Above 24 MP, use this path with a region-decodable photo, such as JPEG. The supported input bounds are 120 MP and 24,000 pixels per side. Peak memory and export time depend on the device, format and layer count. Save to gallery writes to Pictures/Focalis through MediaStore on API 29+. Earlier versions use the share sheet.

## Build

Use Node 22 or newer, npm, curl, Java 21 and Android SDK 35. Run the following from the repository root.

```sh
npm ci
npm run assets
npm run build
npm run android
cd android
bash gradlew assembleDebug
```

The APK is in `android/app/build/outputs/apk/debug/app-debug.apk`. Android files are generated from Capacitor and the versioned sources in `native/`. Re-run the web build and Android sync after source changes. CI publishes the debug APK as `custom-depth-debug-apk`. Debug certificates may differ between builds.

For the browser preview, run `npm run dev` after installing dependencies and preparing assets. No photos are sent to a remote inference service. Build time downloads are pinned by revision and SHA-256. See `scripts/assets.mjs` and `public/NOTICE.txt`. The build converts large MI-GAN convolution weights to symmetric INT8 with one scale per output channel. Operators may expand weights to float at runtime.

## Android photo import

Depth and portrait inference run in a private Android service in a separate process. Android 15 and later use the native CPU backend because NNAPI was deprecated in Android 15. Physical devices on Android 10–14 can request NNAPI with a CPU fallback. Preview images and prediction results pass through private temporary files, which the app deletes after reading. The Android editing preview is limited to a 1280 px long side. Zoom and export still use the original photo.

If the first model stops, the photo stays open with manual depth editing. In Depth, choose **Retry depth with compatibility mode** to run a single local WASM model. A failed second model keeps the first prediction. MI-GAN uses a WASM worker. If Android terminates the WebView renderer, Focalis reopens the editor. Saved projects remain on the device, but unsaved edits may be lost.

## Verification

See [feature checks and device test coverage](VERIFICATION.md) for sample edits and limits of the automated checks.

- `npm test` checks fusion, optical math, packing, layer history, masks, selection and tile coverage.
- Run `npx playwright install chromium` or set `CHROME_PATH` to a Chromium executable. After a production build, `npm run test:visual` checks real model inference, quantization error, protected pixels, lens variants, tile seams, gestures, project reopening and export. It compares both a full small image and a 1024 × 512 region at 108 MP coordinates with the same areas rendered as separate tiles. Screenshots are stored under `test-results/`.
- The Android workflow validates 50 MP and 108 MP synthetic PNG streams with an 80 MB Java heap. The Android 16 emulator tests cover a 12 MP JPEG, repeated imports, a multi-tile PNG saved to the gallery, and recovery after interrupting the AI process.

## Limits

Monocular depth, portrait matting and generated backgrounds are estimates. Glass selection is guided by a user outline and local image cues. Object selection uses connected colour and depth regions. These tools can miss transparent boundaries, fine hair or objects spanning several depth planes. The renderer caps blur radius at 192 pixels for predictable tile sizes. Aperture effects approximate camera optics and cannot guarantee halo-free edges or metric depth. Large PNG encoder tests alone do not establish a particular phone's full 108 MP editing performance.
