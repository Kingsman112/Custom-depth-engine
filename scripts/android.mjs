import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
const cap = (...args) =>
  execFileSync(process.execPath, ['node_modules/@capacitor/cli/bin/capacitor', ...args], {
    stdio: 'inherit',
  })
if (!existsSync('android')) cap('add', 'android')
const app = 'android/app/',
  dir = app + 'src/main/java/studio/customdepth/engine/'
const tests = dir.replace('/main/', '/androidTest/')
mkdirSync(tests, { recursive: true })
copyFileSync('tests/FocalisDeviceTest.java', tests + 'FocalisDeviceTest.java')
for (const name of [
  'FocalisPlugin.java',
  'InferenceClient.java',
  'InferenceService.java',
  'StripPng.java',
  'MainActivity.java',
])
  copyFileSync('native/' + name, dir + name)
const manifest = app + 'src/main/AndroidManifest.xml'
const xml = readFileSync(manifest, 'utf8')
if (!xml.includes('android:name=".InferenceService"')) {
  if (!xml.includes('</application>')) throw Error('Android application element missing')
  writeFileSync(
    manifest,
    xml.replace(
      '</application>',
      `    <service android:name=".InferenceService"
            android:process=":inference" android:exported="false" />
    </application>`,
    ),
  )
}
const gradle = app + 'build.gradle'
const old = readFileSync(gradle, 'utf8').split('\n// Focalis native libraries')[0]
if (!old.includes('onnxruntime-android'))
  writeFileSync(
    gradle,
    old +
      `
// Focalis native libraries
dependencies {
 implementation 'com.microsoft.onnxruntime:onnxruntime-android:1.22.0'
 implementation 'androidx.exifinterface:exifinterface:1.4.1'
}
android {
 androidResources { noCompress += ['onnx'] }
 defaultConfig {
  minSdk = 24
  versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "2").toInteger()
  versionName = "0.2." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
 }
}
`,
  )
cap('sync', 'android')

// Capacitor regenerates this module on sync. Its test classpath mixes pre-1.8
// JDK extensions with the merged stdlib, which defines the same classes twice.
const cordova = 'android/capacitor-cordova-android-plugins/build.gradle'
const generated = readFileSync(cordova, 'utf8')
if (!generated.includes('org.jetbrains.kotlin:kotlin-bom:'))
  writeFileSync(
    cordova,
    generated +
      `
dependencies {
    androidTestImplementation platform('org.jetbrains.kotlin:kotlin-bom:1.8.22')
}
`,
  )
