# -*- coding: utf-8 -*-
"""把 pptgen 打包成独立 exe。

用法（在 python/pptgen 目录下）：
    python build.py

产物在 python/pptgen/dist/pptgen.exe，开发时主进程会去那里找；
打包 Electron 时它会被放进 resources/pptgen/。

刻意用 Python 脚本而不是 .bat：路径里有中文，批处理要存成 GBK 才行，
用 Python 就没这堆编码问题。
"""

import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = 'pptgen'


def ensure_pyinstaller() -> None:
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print('没装 PyInstaller，正在安装…')
        subprocess.check_call(
            [sys.executable, '-m', 'pip', 'install', 'pyinstaller', '--quiet'],
            stdout=subprocess.DEVNULL,
        )


def main() -> int:
    ensure_pyinstaller()

    # 清掉上次的产物：PyInstaller 有时会留下半旧的文件
    for d in (HERE / 'build', HERE / 'dist'):
        if d.exists():
            shutil.rmtree(d, ignore_errors=True)

    cmd = [
        sys.executable, '-m', 'PyInstaller',
        '--noconfirm',
        '--clean',
        # 控制台程序：它靠 stdin/stdout 上的 JSON 和主进程通信，
        # 而且出错时堆栈要能传到 stderr 被主进程记下来
        '--console',
        '--name', NAME,
        # 单目录：onefile 首启要解压，慢且容易被杀软拦
        '--onedir',
        '--distpath', str(HERE / 'dist'),
        '--workpath', str(HERE / 'build'),
        '--specpath', str(HERE),
        str(HERE / 'pptgen.py'),
    ]
    print('正在打包…')
    subprocess.check_call(cmd)

    exe = HERE / 'dist' / NAME / f'{NAME}.exe'
    if not exe.exists():
        print(f'打包完成但没找到 {exe}')
        return 1
    print(f'\n打包完成：{exe}')
    print(f'大小：{exe.stat().st_size / 1024 / 1024:.1f} MB（含整个目录）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
