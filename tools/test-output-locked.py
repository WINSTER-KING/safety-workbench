# -*- coding: utf-8 -*-
"""验证「目标 pptx 被占用」时报的是人话，而不是 PermissionError。

做法是用 Windows 的 CreateFileW(dwShareMode=0) 把目标文件**独占**打开——
效果和"用户正开着 PowerPoint 看这一版"一样，这时候任何写操作都会被拒。

用法：python tools/test-output-locked.py
"""
import ctypes
import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / 'python' / 'pptgen' / 'dist' / 'pptgen' / 'pptgen.exe'
TEMPLATE = ROOT / 'resources' / 'ppt-template.pptx'
TMP = Path('C:/Users/user/AppData/Local/Temp')
TARGET = TMP / '被占用的测试.pptx'
JOB = TMP / 'ppt-job-locked.json'

GENERIC_READ = 0x80000000
OPEN_EXISTING = 3
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value

if not EXE.exists():
    print(f'✗ 没找到 {EXE}，先在 python/pptgen 里跑 python build.py')
    sys.exit(1)

# 目标文件先存在（模拟"上次已经生成过一份"）
shutil.copyfile(TEMPLATE, TARGET)

JOB.write_text(
    json.dumps(
        {
            'templatePath': str(TEMPLATE),
            'outputPath': str(TARGET),
            'pages': [
                {
                    'slideIndex': 0,
                    'table': {'headers': ['A', 'B'], 'rows': [['1', '2']]},
                }
            ],
        },
        ensure_ascii=False,
    ),
    encoding='utf-8',
)

# 独占打开：dwShareMode = 0，别的进程一律读写不了
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
kernel32.CreateFileW.restype = ctypes.c_void_p
handle = kernel32.CreateFileW(str(TARGET), GENERIC_READ, 0, None, OPEN_EXISTING, 0, None)
if handle in (None, INVALID_HANDLE_VALUE):
    print(f'✗ 独占打开失败，错误码 {ctypes.get_last_error()}')
    sys.exit(1)
print(f'已把 {TARGET.name} 独占锁住，现在跑生成……')

try:
    proc = subprocess.run(
        [str(EXE), str(JOB)], capture_output=True, timeout=120
    )
    out = proc.stdout.decode('utf-8', 'replace').strip()
    line = out.splitlines()[-1] if out else ''
    print('stdout:', line[:400])
    try:
        result = json.loads(line)
    except Exception as e:
        print(f'✗ 返回的不是 JSON：{e}')
        sys.exit(1)

    ok = True
    if result.get('ok') is not False:
        print('✗ 应该失败却成功了')
        ok = False
    if result.get('errorCode') != 'output-locked':
        print(f"✗ errorCode 应为 output-locked，实际 {result.get('errorCode')!r}")
        ok = False
    msg = result.get('error') or ''
    if 'PowerPoint' not in msg:
        print('✗ 提示里没告诉用户是 PowerPoint 占着')
        ok = False
    if 'PermissionError' in msg or 'Errno' in msg:
        print('✗ 提示里还带着原始英文报错')
        ok = False
    print('\n给用户看的原话：')
    for line in msg.splitlines():
        print('   ', line)
    print('\n结果:', '通过' if ok else '不通过')
    sys.exit(0 if ok else 1)
finally:
    kernel32.CloseHandle(ctypes.c_void_p(handle))
