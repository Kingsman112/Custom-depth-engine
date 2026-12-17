# Focalis feature checks

Use a recent Android System WebView with WebGL 2. The GitHub workflow uploads a debug APK after the browser and Android tests succeed.

## Depth, subjects and optics

| Tool | What to try | What it measures or estimates |
| --- | --- | --- |
| Depth → Confidence | Import a photo with a fence or foliage. Compare depth and agreement. | Two aligned Depth Anything predictions. They can agree on an incorrect depth. |
| Hair & portrait | Open a portrait with loose strands. Toggle Protection and correct missed areas with Protect or Blur brush. | MODNet alpha plus colour-guided refinement. Hair, hats and accessories need visual inspection. |
| Select object | Tap a coloured object and vary Selection tolerance on the next selection. | A connected colour and depth region. A subject with multiple disconnected parts can need several taps. |
| Fine detail | Tap a small subject. Hide and show its Fine depth layer in Layers. | A local depth pass matched to scene depth. Magnification cannot restore missing source detail. |
| Glass matte | Adjust Glass opacity and trace a glass. Check reflections in bright and dark areas. | User-guided transparency, edge and highlight cues. It does not independently identify arbitrary glass objects. |
| Rebuild background | Protect a person or outline glass, then inspect View background. Regenerate after shape changes. | MI-GAN fills occluded regions at up to 768 px on the long side. Details behind the subject are synthesized. |
| Occlusion and colour | Compare a contrasting foreground edge with and without a background layer. | Depth rejection, mask dilation, and compositing reduce fringes. Very fine or translucent edges can still show halos. |
| Lens | Set a foreground focus, switch f/1.4 to f/8 and adjust Focus distance. Add a second focus plane. | Thin-lens blur with assumed relative depth scale, a 36 mm sensor and a 192 px radius cap. |
| Optical settings | Try a point-light background with Custom blades. Change blades, rotation, swirl, highlights and aberration separately. | GPU aperture sampling and stylized optical effects. Calibration against a specific camera would require known intrinsics and metric depth. |

## Editor and files

- Pinch to zoom into the original. Pan with two fingers or the Pan button. Compare displays the draggable original/edited split.
- Choose Paint depth, set the smallest radius and turn on Depth map. At high magnification a tap changes one source pixel. Follow edges limits brush spill and snaps lasso points. Preview and final export share rasterization code.
- In Layers, fade, hide, reorder and delete edits. Undo, save a named project, reload it and redo. The original and 60-step history live in IndexedDB. Clearing application data removes them.
- On Android 10 or newer, save to Pictures/Focalis and inspect the result in Photos. Verify orientation with a rotated camera JPEG. Try cancellation, a retry, and Share. For older Android devices use Share.
- For a 50 or 108 MP photo use a region-decodable source and select PNG. Verify output dimensions and inspect fine edges at 100%. Check available storage for the original, cached output, gallery copy and any saved projects. JPEG and WebP export are limited to 24 MP.

## Scope of automation

- Unit tests check depth fusion, precision edits, history, optical math and tile coverage.
- Chromium checks include actual networks, MI-GAN INT8 error against the original weights, protected pixels, lens variants, tiled rendering, touch gestures, project reopening and export. The large-image visual comparison covers a 1024 × 512 swath of a synthetic 12000 × 9000 scene.
- Java verifies a complete synthetic PNG stream at 8192 × 6144 and 12000 × 9000 with an 80 MB heap. This isolates encoder memory from the rest of the app.
- The Android 16 emulator imports a generated 567 × 341 image, requires both native depth models, checks a two-tile PNG through MediaStore and opens Compare after saving. A second import uses a high-detail 4000 × 3000 JPEG. A separate test interrupts the private AI process and retries with a single local model.
- A physical device is needed to measure real-photo accuracy, interactive frame rate, thermals and full-resolution peak memory. The app requests NNAPI on Android 10–14 phones and uses native CPU on Android 15 and newer. Background generation uses WASM.

## Repeat the Android checks

Run the build and sync commands in [README.md](README.md). Start an Android 16 (API 36) emulator. The tests write a small image to Pictures/Focalis and interrupt only the test app's inference process.

```sh
cd android
bash gradlew :capacitor-cordova-android-plugins:checkDebugAndroidTestDuplicateClasses :app:assembleDebug
bash gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=studio.customdepth.engine.FocalisDeviceTest
```

Run `npm run android` after a Capacitor sync so the generated Cordova module receives the Kotlin version alignment used for the test build.
