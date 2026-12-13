"""打包独立便携目录；拒绝将已有用户数据带入发布包。"""
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile

# CI 可能使用不支持中文的默认控制台编码，确保成功提示不会导致打包任务失败。
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='backslashreplace')

if len(sys.argv) != 3:
    raise SystemExit('用法：python scripts/package-portable.py <便携目录> <输出 ZIP>')

portable = Path(sys.argv[1]).resolve(strict=True)
output = Path(sys.argv[2]).resolve()
data = portable / 'fastmd-data'
files = [portable / 'FastMD.exe', portable / 'WebView2Loader.dll']
if not data.is_dir() or any(data.iterdir()) or not all(p.is_file() for p in files):
    raise SystemExit('便携目录必须包含程序、WebView2 加载器和空的 fastmd-data 目录')
if output.is_relative_to(portable):
    raise SystemExit('输出 ZIP 不能放在便携目录中')
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, 'x', compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for file in files:
        archive.write(file, file.name)
    archive.writestr('fastmd-data/', b'')
print(f'便携压缩包已生成：{output}')
