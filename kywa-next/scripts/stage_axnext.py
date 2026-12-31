"""Build the AX-NEXT runtime. An operational ZIP is created only in a private directory."""
import argparse
import ast
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from axnext_vendor import dependencies

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "deploy" / "axnext"
BASE = "/apps/kywa-safety"
OUTPUT_NAME = "kywa-safety-axnext-preflight.zip"
SETTINGS_PATH = "server-config/settings.json"
PROTECTED_FIELDS = {"GOOGLE_SERVICE_ACCOUNT_JSON","SPREADSHEET_ID","DRIVE_FOLDER_ID","GEMINI_API_KEY",
                    "GEMINI_MODEL","KOSHA_API_KEY","LAW_API_OC","ADMIN_PIN_HASH","SESSION_SECRET","ALLOW_LEGACY_WRITES"}
FONT_IMPORT = re.compile(r"""(?m)^@import url\(['"]https://fonts\.googleapis\.com/[^'"]+['"]\);\s*""")


def python_sources():
    """Include local imports, also those used only by a photo or report request."""
    directory = ROOT / "backend"
    modules = {path.stem: path for path in directory.glob("*.py")}
    pending = ["__init__", "ax_config", "main"]
    included = {}
    while pending:
        name = pending.pop()
        if name in included:
            continue
        data = modules[name].read_bytes()
        included[name] = data
        for item in ast.walk(ast.parse(data)):
            if not isinstance(item, ast.ImportFrom) or item.level != 1:
                continue
            dependencies = [item.module.split(".")[0]] if item.module else [node.name for node in item.names]
            pending.extend(dep for dep in dependencies if dep in modules)
    return {"backend/" + name + ".py": data for name, data in included.items()}


def browser_assets(esbuild, modules, temp):
    app = ROOT / "frontend" / "app"
    lock = json.loads((ROOT / "frontend/package-lock.json").read_text("utf-8"))["packages"]
    licenses = {}
    for name in ("react", "react-dom", "scheduler", "lucide-react"):
        dep = modules / name
        installed = json.loads((dep / "package.json").read_text("utf-8"))["version"]
        if installed != lock["node_modules/" + name]["version"]:
            raise ValueError(f"Frontend lockfile mismatch: {name}")
        license_files = [p for p in dep.iterdir() if p.is_file() and p.name.lower().startswith("license")]
        if not license_files:
            raise ValueError(f"Missing license: {name}")
        for path in license_files:
            licenses[f"licenses/{name}-{path.name}.txt"] = path.read_bytes()
    subprocess.run([
        str(esbuild), str(TEMPLATE / "ui.tsx"), "--bundle", "--format=iife",
        "--platform=browser", "--target=es2020", "--jsx=automatic", "--minify",
        "--legal-comments=eof", '--define:process.env.NODE_ENV="production"',
        f"--define:process.env.NEXT_PUBLIC_APP_BASE_PATH={json.dumps(BASE)}",
        '--define:process.env.NEXT_PUBLIC_AXNEXT="1"', f"--outfile={temp / 'ui.js'}",
    ], env={**os.environ, "NODE_PATH": str(modules)}, check=True, cwd=ROOT)
    css = "\n".join((app / name).read_text("utf-8") for name in
                    ("globals.css", "themes.css", "premium.css", "workspace.css", "focus.css", "kywa-list.css"))
    css = FONT_IMPORT.sub("", css)
    if re.search(r"@import\s|url\(\s*['\"]?(?:https?:)?//", css, re.I):
        raise ValueError("AX does not allow remotely hosted CSS assets")
    assets = {"index.html": (TEMPLATE / "index.html").read_bytes(), "ui.css": css.encode(),
              "ui.js": (temp / "ui.js").read_bytes(),
              "build-config.json": json.dumps({"basePath": BASE}).encode()}
    public = ROOT / "frontend/public"
    for name in ("kywa_logo.png", "kywa-safety-icon-v1.ico", "kywa-safety-icon-v1-32.png",
                 "kywa-safety-icon-v1-180.png", "kywa-safety-icon-v1-512.png"):
        assets[name] = (public / name).read_bytes()
    return {**licenses, **{"frontend/out/" + name: data for name, data in assets.items()}}


def browser_report(esbuild, modules, temp):
    with ZipFile(ROOT / "backend/assets/hwpx-semantic-source.zip") as source:
        lock = json.loads(source.read("package-lock.json"))["packages"]
        for name in ("jszip","@xmldom/xmldom"):
            version = json.loads((modules / name / "package.json").read_text("utf-8"))["version"]
            if version != lock["node_modules/" + name]["version"]:
                raise ValueError(f"HWPX lockfile mismatch: {name}")
        licenses = {}
        for path in source.namelist():
            if path.startswith("licenses/") and not path.endswith("/"):
                licenses[path.replace("licenses/", "licenses/hwpx/", 1).replace("@","")] = source.read(path)
            if path == "entry.ts" or path.startswith("vendor/") and path.endswith(".ts"):
                dest = temp / path
                dest.parent.mkdir(parents=True, exist_ok=True)
                code = source.read(path).decode("utf-8")
                if path == "entry.ts":
                    code, separator, _ = code.partition("if(require.main===module)")
                    if not separator:
                        raise ValueError("Review the updated HWPX CLI entry before packaging")
                if "Buffer.from(" in code:
                    code = re.sub(r"""new Uint8Array\(Buffer\.from\((.*?),\s*['"]base64['"]\)\)""",
                                  r"Uint8Array.from(atob(\1), c => c.charCodeAt(0))", code)
                    if "Buffer.from(" in code:
                        raise ValueError(f"Unsupported browser HWPX source: {path}")
                dest.write_text(code, encoding="utf-8")
    output = temp / "hwpx.js"
    subprocess.run([str(esbuild), str(temp / "entry.ts"), "--bundle", "--format=iife", "--global-name=KywaHwpx",
                    "--platform=browser", "--target=es2020", "--minify", "--legal-comments=eof",
                    f"--outfile={output}"], env={**os.environ,"NODE_PATH":str(modules)}, check=True)
    return {**licenses, "frontend/out/hwpx.js":output.read_bytes()}


def private_settings(path, destination):
    from dotenv import dotenv_values
    # The secrets file and output stay in a dedicated directory outside every Git worktree.
    for location in (path, destination):
        if any((p / ".git").exists() for p in (location, *location.parents)):
            raise ValueError("Keep the production package and configuration outside Git")
    if not destination.is_relative_to(path.parent) or destination == path.parent:
        raise ValueError("Choose a private output subdirectory beside the server configuration")
    env = dotenv_values(path, encoding="utf-8-sig", interpolate=False)
    if env.get("ORGANIZATION_ID") != "kywa" or env.get("APP_ENV") != "production":
        raise ValueError("Expected the KYWA AX production settings")
    if not all(isinstance(env.get(k), str) and env[k] for k in PROTECTED_FIELDS):
        raise ValueError("Required AX settings are missing")
    values = {k:env[k] for k in sorted(PROTECTED_FIELDS)}
    return json.dumps(values, ensure_ascii=False).encode()


def archive(entries, destination, private=None):
    directories = {p for name in entries for p in Path(name).parents if p != Path(".")}
    if len(entries) + len(directories) > 1000 or sum(map(len, entries.values())) > 256 * 1024**2:
        raise ValueError("AX archive exceeds entry or expanded size limits")
    for name, data in entries.items():
        parts = name.split("/")
        if len(parts) > 12 or any(not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", p)
                                  or p in {"id_rsa", "id_ed25519"} for p in parts):
            raise ValueError(f"AX-invalid path: {name}")
        if len(data) > 64 * 1024**2 or (name != SETTINGS_PATH and re.search(
                rb"-----BEGIN (?:RSA )?PRIVATE KEY-----(?:\\n|\s)+[A-Za-z0-9+/=]{40,}",data)):
            raise ValueError(f"AX-invalid content: {name}")
    if (private is not None) != (SETTINGS_PATH in entries) or entries.get(SETTINGS_PATH) != private:
        raise ValueError("Unexpected registration settings in package")
    destination.mkdir(parents=True, exist_ok=True)
    # Assemble and verify completely before replacing a previous local candidate.
    with tempfile.TemporaryDirectory(dir=destination) as work:
        output_name = "kywa-safety-axnext-private.zip" if private else OUTPUT_NAME
        staged = Path(work) / output_name
        with ZipFile(staged, "w") as package:
            for name, data in sorted(entries.items()):
                member = ZipInfo(name)
                member.create_system = 3
                member.external_attr = (0o100600 if name == SETTINGS_PATH else 0o100644) << 16
                package.writestr(member, data, compress_type=ZIP_DEFLATED)
        with ZipFile(staged) as package:
            if package.testzip() is not None or staged.stat().st_size > 64 * 1024**2:
                raise ValueError("Invalid AX ZIP")
        target = destination / output_name
        for attempt in range(30):
            try:
                staged.replace(target)
                break
            except PermissionError:
                if attempt == 29:
                    raise
                time.sleep(0.5)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--esbuild", type=Path, required=True, help="Pinned esbuild executable")
    parser.add_argument("--node-modules", type=Path, default=ROOT / "frontend/node_modules")
    parser.add_argument("--hwpx-modules", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "local-data/axnext")
    parser.add_argument("--private-config", type=Path)
    parser.add_argument("--wheel-cache", type=Path, default=ROOT / "local-data/axnext-cache")
    args = parser.parse_args()
    entries = python_sources()
    # Active targets are checked against all institutional profiles by Settings.validate_runtime.
    backend = ROOT / "backend"
    for collection in ("organizations/*.json", "policies/*.json", "risk_profiles/kywa.json",
                       "assets/*-LICENSE.txt"):
        for path in backend.glob(collection):
            entries[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    entries["app.py"] = (TEMPLATE / "app.py").read_bytes()
    entries["axnext.json"] = (TEMPLATE / "axnext.json").read_bytes()
    entries["AX-BUILD.json"] = json.dumps({
        "base_path": BASE,
        "default_environment": {"APP_ENV": "production", "AUTH_MODE": "pin",
                                "ORGANIZATION_ID": "kywa", "APP_BASE_URL": "https://ax.kywa.or.kr",
                                "APP_BASE_PATH": BASE},
    }).encode()
    with tempfile.TemporaryDirectory() as temp:
        entries.update(browser_assets(args.esbuild.resolve(), args.node_modules.resolve(), Path(temp)))
        entries.update(browser_report(args.esbuild.resolve(), args.hwpx_modules.resolve(), Path(temp)))
    entries.update(dependencies(args.wheel_cache.resolve()))
    destination = args.output_dir.resolve()
    private = private_settings(args.private_config.resolve(), destination) if args.private_config else None
    if private:
        entries[SETTINGS_PATH] = private
    target = archive(entries, destination, private)
    print(json.dumps({"purpose": "AX-private-registration" if private else "local-preflight", "files": len(entries),
                      "bytes": target.stat().st_size, "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}))


if __name__ == "__main__":
    main()
