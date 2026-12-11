"""临时修正 GNU 测试 EXE 清单后运行测试；不修改构建产物或发行程序。"""
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

if len(sys.argv) < 2 or os.name != 'nt':
    raise SystemExit('用法：python scripts/test-rust-windows.py <测试 EXE 路径> [测试参数]')

source = Path(sys.argv[1]).resolve(strict=True)
manifest = b'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" xmlns:asmv3="urn:schemas-microsoft-com:asm.v3" manifestVersion="1.0">
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
<asmv3:application><asmv3:windowsSettings xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings"><longPathAware>true</longPathAware></asmv3:windowsSettings></asmv3:application>
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v2"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
</assembly>'''
kernel = ctypes.WinDLL('kernel32', use_last_error=True)
kernel.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
kernel.BeginUpdateResourceW.restype = wintypes.HANDLE
kernel.UpdateResourceW.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, wintypes.WORD, ctypes.c_void_p, wintypes.DWORD]
kernel.UpdateResourceW.restype = wintypes.BOOL
kernel.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
kernel.EndUpdateResourceW.restype = wintypes.BOOL

with tempfile.TemporaryDirectory(prefix='fastmd-rust-test-') as directory:
    executable = Path(directory) / 'test.exe'
    shutil.copy2(source, executable)
    loader = source.parent / 'WebView2Loader.dll'
    if loader.is_file():
        shutil.copy2(loader, directory)
    handle = kernel.BeginUpdateResourceW(str(executable), False)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    data = ctypes.create_string_buffer(manifest)
    if not kernel.UpdateResourceW(handle, 24, 1, 1033, data, len(manifest)):
        raise ctypes.WinError(ctypes.get_last_error())
    if not kernel.EndUpdateResourceW(handle, False):
        raise ctypes.WinError(ctypes.get_last_error())
    result = subprocess.run([str(executable), *sys.argv[2:]], check=False)
    sys.exit(result.returncode)
