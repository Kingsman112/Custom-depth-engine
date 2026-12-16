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
for (const name of ['FocalisPlugin.java', 'StripPng.java', 'MainActivity.java'])
  copyFileSync('native/' + name, dir + name)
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
