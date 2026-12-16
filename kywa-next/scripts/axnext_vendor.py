"""Select the AX Linux/Python 3.12 wheelhouse and verify every input before use."""
import hashlib
import io
import json
import re
from pathlib import Path, PurePosixPath
from urllib.request import urlopen
from zipfile import ZipFile

from packaging.utils import parse_wheel_filename


ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "deploy/axnext/runtime-lock.json"
VERSIONS = {
    "openpyxl": "3.1.5", "et-xmlfile": "2.0.0", "reportlab": "4.5.1",
    "pydantic-settings": "2.15.0", "python-dotenv": "1.2.4", "typing-inspection": "0.4.4",
    "google-api-python-client": "2.200.0", "google-auth": "2.59.0", "google-api-core": "2.39.0",
    "httplib2": "0.32.0", "uritemplate": "4.2.0", "pyparsing": "3.3.3",
    "cryptography": "51.0.1", "cffi": "2.1.1", "pyasn1": "0.6.5",
    "pyasn1-modules": "0.4.2", "packaging": "26.3", "pillow-heif": "1.9.0",
}
FONT_ROOT = "https://raw.githubusercontent.com/google/fonts/1c96438dec81b2b5078557d91315e31fb29b9462/ofl/nanumgothic/"
FONTS = {
    "NanumGothic-Regular.ttf": ("backend/assets/NanumGothic.ttf","76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31"),
    "NanumGothic-Bold.ttf": ("backend/assets/NanumGothicBold.ttf","f96298f9fb18e364d2370f4c3ce948ac67a2b61af992d7234bc15c42b033c674"),
    "OFL.txt": ("licenses/nanumgothic-OFL.txt","eeacf16032901d0ed0456876ec77b8f0fda6b3fecec7d972f8543eb602e6c30f"),
}


def compatible(filename):
    if not filename.endswith(".whl"):
        return False
    for tag in parse_wheel_filename(filename)[3]:
        if tag.interpreter == "py3" and tag.abi == "none" and tag.platform == "any":
            return True
        platform = re.fullmatch(r"manylinux_2_(\d+)_x86_64", tag.platform)
        if not platform or int(platform[1]) > 34:
            continue
        if tag.interpreter == "cp312" and tag.abi == "cp312":
            return True
        stable = re.fullmatch(r"cp3(\d+)", tag.interpreter)
        if stable and int(stable[1]) <= 12 and tag.abi == "abi3":
            return True
    return False


def resolve():
    result = {}
    for name, version in VERSIONS.items():
        with urlopen(f"https://pypi.org/pypi/{name}/{version}/json", timeout=30) as response:
            metadata = json.load(response)
        choices = [v for v in metadata["urls"] if compatible(v["filename"]) and not v["yanked"]]
        if not choices:
            raise ValueError(f"No compatible AX wheel for {name} {version}")
        item = min(choices, key=lambda v: v["size"])
        result[name] = dict(version=version, filename=item["filename"], url=item["url"], sha256=item["digests"]["sha256"])
    LOCK.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def checked(cache, name, url, sha):
    path = cache / name
    if not path.is_file():
        with urlopen(url, timeout=60) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != sha:
            raise ValueError(f"Integrity check failed: {name}")
        path.write_bytes(data)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError(f"Integrity check failed: {name}")
    return data


def runtime_file(package, name):
    path = PurePosixPath(name)
    parts = path.parts
    if not parts or ".." in parts or path.is_absolute():
        return False
    if ".dist-info" in parts[0]:
        return path.name == "METADATA" or any(
            p.lower().startswith(("license", "copying", "notice", "authors")) for p in parts[1:])
    if any(p in {"test", "tests", "examples", "docs", "__pycache__", "tools"} for p in parts):
        return False
    if package == "google-api-python-client" and "documents" in parts:
        return path.name in {"drive.v3.json","sheets.v4.json"}
    if package == "google-api-core":
        return path.name in {"__init__.py","version.py","_python_version_support.py","_python_package_support.py",
                             "general_helpers.py","client_options.py","universe.py","version_header.py"}
    if package == "pyasn1-modules":
        # Only the certificate and PKCS8 modules used by google.auth.crypt and their imports.
        return path.name in {"__init__.py","pem.py","rfc2459.py","rfc5208.py","rfc2251.py"}
    if package == "reportlab":
        if parts[:2] in {("reportlab","graphics"),("reportlab","platypus")}:
            return False
        if "fonts" in parts:
            return path.suffix.lower() in {".afm",".pfb",".ttf",".txt"}
    if package == "cffi":
        return path.name.startswith("_cffi_backend.") and path.suffix == ".so"
    return path.suffix in {".py",".so",".gz",".yaml",".txt"} or ".so." in path.name


def dependencies(cache):
    cache.mkdir(parents=True, exist_ok=True)
    entries = {}
    pin = json.loads(LOCK.read_text("utf-8"))
    if {name: v["version"] for name,v in pin.items()} != VERSIONS:
        raise ValueError("AX runtime lock does not match versions")
    for name, spec in pin.items():
        if not compatible(spec["filename"]):
            raise ValueError(f"Incompatible ABI for {name}")
        wheel = checked(cache, spec["filename"], spec["url"], spec["sha256"])
        with ZipFile(io.BytesIO(wheel)) as package:
            for path in package.namelist():
                if not path.endswith("/") and runtime_file(name, path):
                    target = "vendor/" + path
                    if target in entries:
                        raise ValueError(f"Duplicate package file: {target}")
                    entries[target] = package.read(path)
    # Check the actual Linux extension supplied to AX, independently of host Python's ssl.
    version = VERSIONS["cryptography"]
    metadata = entries[f"vendor/cryptography-{version}.dist-info/METADATA"]
    binary = entries["vendor/cryptography/hazmat/bindings/_rust.abi3.so"]
    if (f"Version: {version}".encode() not in metadata.splitlines()
            or binary[:5] != b"\x7fELF\x02" or binary[18:20] != b"\x3e\x00"
            or b"OpenSSL 4.1.1 " not in binary):
        raise ValueError("Unexpected AX cryptography/OpenSSL build")
    for name,(dest,sha) in FONTS.items():
        entries[dest] = checked(cache, name, FONT_ROOT + name, sha)
    return entries


if __name__ == "__main__":
    resolve()
