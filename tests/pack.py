# -*- coding: utf-8 -*-
"""
打包脚本：把 job-form-filler/ 打成可分发的 zip，并做完整性校验。

用法（在项目根目录）：
    python tests/pack.py
产物：
    dist/job-form-filler-<manifest version>.zip

只打包扩展运行所需文件与文档，不包含 tests/、node_modules/、dist/ 与 icons/icon.svg。
"""
import hashlib
import json
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "job-form-filler"
DIST = ROOT / "dist"

# 白名单：zip 内相对 job-form-filler/ 的文件
FILES = [
    "manifest.json",
    "popup.html",
    "popup.js",
    "content.js",
    "rules.js",
    "README.md",
    "TEST_CHECKLIST.md",
    "test-form.html",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
]
TOP = "job-form-filler"


def main():
    manifest_path = SRC / "manifest.json"
    if not manifest_path.is_file():
        raise SystemExit(f"找不到 {manifest_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    version = manifest.get("version", "0.0.0")

    missing = [rel for rel in FILES if not (SRC / rel).is_file()]
    if missing:
        raise SystemExit("缺少待打包文件：" + "、".join(missing))

    DIST.mkdir(exist_ok=True)
    zip_path = DIST / f"{TOP}-{version}.zip"
    if zip_path.exists():
        zip_path.unlink()

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in FILES:
            src_file = SRC / rel
            arcname = f"{TOP}/{rel}"
            # 固定时间戳，便于复现构建（zip 格式最早只支持 1980-01-01）
            info = zipfile.ZipInfo(arcname, date_time=(2025, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, src_file.read_bytes())

    # ---------------- 校验 ----------------
    errors = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            errors.append(f"zip 内文件损坏：{bad}")
        names = zf.namelist()
        expected = [f"{TOP}/{rel}" for rel in FILES]
        if names != expected:
            errors.append(f"zip 条目与白名单不一致：{names}")
        if any(".." in n or n.startswith("/") for n in names):
            errors.append("zip 内存在不安全路径")
        if any("node_modules" in n or n.startswith("tests/") or n.endswith(".svg") for n in names):
            errors.append("zip 内混入了开发文件")

        # manifest 引用的文件必须都在包里
        refs = [manifest["action"]["default_popup"]]
        refs += list(manifest.get("icons", {}).values())
        refs += list(manifest["action"].get("default_icon", {}).values())
        for cs in manifest.get("content_scripts", []):
            refs += cs.get("js", [])
        for ref in refs:
            if f"{TOP}/{ref}" not in names:
                errors.append(f"manifest 引用的文件不在 zip 内：{ref}")

    # 解压到空目录做“对方视角”校验
    tmp = Path(tempfile.mkdtemp(prefix="jf-pack-verify-"))
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(tmp)
        unpacked = tmp / TOP
        if not (unpacked / "manifest.json").is_file():
            errors.append("解压后顶层目录缺少 manifest.json")
        else:
            m = json.loads((unpacked / "manifest.json").read_text(encoding="utf-8"))
            if m.get("manifest_version") != 3:
                errors.append("manifest_version 不是 3")
            if m.get("version") != version:
                errors.append("解压后的 manifest 版本不一致")
        for rel in FILES:
            p = unpacked / rel
            if not p.is_file() or p.stat().st_size == 0:
                errors.append(f"解压后文件缺失或为空：{rel}")
    finally:
        # 只清理本次创建的临时目录（位于系统临时目录，名称带固定前缀）
        shutil.rmtree(tmp, ignore_errors=True)

    if errors:
        print("打包校验失败：")
        for e in errors:
            print("  - " + e)
        raise SystemExit(1)

    size = zip_path.stat().st_size
    sha = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    print(f"已生成：{zip_path}")
    print(f"大小：{size} 字节（{size / 1024:.1f} KB）")
    print(f"SHA256：{sha}")
    print("包含文件（解压后顶层目录 job-form-filler/）：")
    with zipfile.ZipFile(zip_path, "r") as zf:
        for info in zf.infolist():
            print(f"  {info.filename}  ({info.file_size} 字节)")
    print("校验通过：条目完整、manifest 可解析、引用文件齐全、无开发文件。")


if __name__ == "__main__":
    main()
