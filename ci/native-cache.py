"""Cache only the Cocos shared library built by this repository's Android job."""
from hashlib import sha256
import os
from pathlib import Path
import re
import shutil
import sys
import zipfile

abi = os.environ["ABI"]
variant = os.environ.get("ANDROID_VARIANT", "debug")
machine = {"arm64-v8a": 183, "x86_64": 62}[abi]
native = Path("table/native/engine")
project = Path("table/build/android/proj")
app = native / "android/app"
cache = Path("native-cache")
library = cache / "libcocos.so"
checksum = cache / "sha256.txt"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fingerprint():
    require(variant in ("debug", "release"), "Unexpected build type")
    # The generated Gradle and cmake files capture engine features and build options.
    # Exclude game resources, Kotlin, Java, and signing configuration.
    inputs = {Path("ci/native-cache.py"), Path("client/android.json"),
              project / "cfg.cmake", project / "build.gradle", app / "build.gradle",
              project / "gradle/wrapper/gradle-wrapper.properties"}
    for file in native.rglob("*"):
        if file.name == "CMakeLists.txt" or file.suffix.lower() in {
            ".cpp", ".c", ".h", ".hpp", ".cc", ".s", ".inl", ".cmake", ".gradle"
        }:
            inputs.add(file)
    properties = (project / "gradle.properties").read_text(encoding="utf-8")
    flags = sorted(line.strip() for line in properties.splitlines() if line.startswith("PROP_"))
    cfg = (project / "cfg.cmake").read_text(encoding="utf-8")
    require("set(USE_WEBVIEW OFF" in cfg and "set(USE_V8_DEBUGGER OFF" in cfg, "Unexpected engine configuration")
    digest = sha256("\n".join(flags).encode())
    for file in sorted(inputs):
        digest.update(file.as_posix().encode() + b"\0" + sha256(file.read_bytes()).digest())
    key = f"native-{os.environ['SDK_KEY']}-ndk{os.environ['NDK']}-{variant}-{abi}-{digest.hexdigest()}"
    print(f"{len(inputs)} native inputs, {key}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print("key=" + key, file=output)


def verify(data):
    require(data[:6] == b"\x7fELF\x02\x01", "Expected a 64-bit little-endian ELF library")
    require(int.from_bytes(data[16:18], "little") == 3, "Expected a shared object")
    require(int.from_bytes(data[18:20], "little") == machine, "Incorrect ELF architecture")
    return sha256(data).hexdigest()


def reuse():
    digest = verify(library.read_bytes())
    require(digest == checksum.read_text().strip(), "Invalid native cache checksum")
    path = app / "build.gradle"
    before = path.read_text(encoding="utf-8")
    after, count = re.subn(r"^([ \t]*)externalNativeBuild \{[\s\S]*?^\1\}", "", before, flags=re.M)
    require(count == 3 and "externalNativeBuild" not in after and
            "jniLibs.srcDirs" in after, "Unexpected Cocos Gradle template")
    path.write_text(after, encoding="utf-8")
    target = app / "libs" / abi
    target.mkdir(parents=True, exist_ok=True)
    shutil.copy2(library, target / library.name)
    print(f"Reusing {abi} libcocos.so {digest}. CMake and Ninja skipped.")


def inspect(apk):
    with zipfile.ZipFile(apk) as package:
        libs = [p for p in package.namelist() if p.startswith("lib/") and p.endswith(".so")]
        require(libs == [f"lib/{abi}/libcocos.so"], f"Unexpected native files: {libs}")
        require(b"this.showFPS = false" in package.read("assets/application.js"), "Profiler still enabled")
        for name in ["assets/LICENSE-Cocos.txt", "assets/licenses/LICENSE_v8.txt",
                     "assets/licenses/Cocos-Android-template.txt"]:
            require(package.getinfo(name).file_size > 0, f"Missing notice {name}")
        data = package.read(libs[0])
    digest = verify(data)
    if library.exists():
        require(digest == checksum.read_text().strip(), "APK does not match the restored library")
    else:
        cache.mkdir(exist_ok=True)
        library.write_bytes(data)
        checksum.write_text(digest + "\n", encoding="ascii")
    print(f"Verified {abi} libcocos.so {digest} ({len(data)} bytes)")


if __name__ == "__main__":
    if sys.argv[1] == "key":
        fingerprint()
    elif sys.argv[1] == "reuse":
        reuse()
    elif sys.argv[1] == "inspect":
        inspect(sys.argv[2])
    else:
        raise ValueError("expected key, reuse or inspect")
