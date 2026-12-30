"""Read-only checks for the installed release on the existing MuMu安卓设备.

Run from the project root with the signed-in lobby open and no current game.
Requires opencv-python. Use --check-video shop FILE.mp4 to check a recording
without connecting to a device. No purchases, claims, logins or matches.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time

import cv2
import verify as device


PAGES = {
    'wallet': ('金豆余额', '刷新记录'),
    'shop': ('商城', '刷新'),
    'account': ('管理账号', '退出登录'),
    'friends': ('好友房', '查看房间'),
    'classic': ('经典斗地主', '刷新余额'),
    'history': ('战绩', '单机斗地主'),
}


def inspect(page, path):
    video = cv2.VideoCapture(str(path))
    # The art in the original interstitial is intentionally used on the login
    # and friends screens. Match only opaque pixels at the RoomBoard position.
    art = cv2.imread('client/android/res/drawable-nodpi/room_pals.webp', cv2.IMREAD_UNCHANGED)
    sample = cv2.resize(art, (152, 130), interpolation=cv2.INTER_AREA)
    opaque = sample[:, :, 3] > 245
    empty, wrong = [], []
    frames = 0
    try:
        while True:
            ok, image = video.read()
            if not ok:
                break
            frames += 1
            ms = round(video.get(cv2.CAP_PROP_POS_MSEC))
            height, width = image.shape[:2]
            unit = min(width / 1280, height / 720)
            x, y = round((width - 1280 * unit) / 2), round((height - 720 * unit) / 2)
            frame = cv2.resize(image[y:height-y, x:width-x], (320, 180), interpolation=cv2.INTER_AREA)
            # A sky-only or solid-color frame lacks the edges of even an empty
            # board. Check every frame because the flash can last just one.
            if cv2.countNonZero(cv2.Canny(frame, 50, 140)) < 600:
                empty.append(ms)
            if page in ('wallet', 'shop', 'classic'):
                diff = cv2.absdiff(frame[42:172, 6:158], sample[:, :, :3])
                if diff[opaque].mean() < 24:
                    wrong.append(ms)
    finally:
        video.release()
    if frames < 2 or empty or wrong:
        raise AssertionError(f'{page}: {frames} frames, blank at {empty[:5]} ms, unrelated panel at {wrong[:5]} ms')
    return frames


def labels(nodes):
    return [node.get('content-desc') or node.get('text', '') for node in nodes]


def lobby():
    nodes = device.lobby_controls()
    if not {'设置', '玩法说明', '战绩'}.issubset(labels(nodes)):
        raise RuntimeError('The lobby is not open')
    if not any(text.endswith('管理账号') for text in labels(nodes)):
        raise RuntimeError('Expected an already signed-in account')
    return nodes


def record(page, output):
    entry, ready = PAGES[page]
    nodes = lobby()
    button, = [node for node in nodes if node.get('clickable') == 'true' and node.get('enabled') == 'true'
               and (node.get('content-desc', '').endswith('，管理账号') if page == 'account'
                    else node.get('content-desc') == entry)]
    x, y, right, bottom = map(int, re.findall(r'[0-9]+', button.get('bounds')))
    remote = '/data/local/tmp/rongxia-loading-' + str(time.time_ns()) + '.mp4'
    if device.device() != device.target:
        raise RuntimeError('Device changed before recording')
    with subprocess.Popen([device.mumu / 'adb.exe', '-s', device.target[2], 'shell', 'screenrecord',
                           '--bit-rate', '7000000', '--time-limit', '5', remote]) as recorder:
        try:
            time.sleep(.35)
            if recorder.poll() is not None:
                raise RuntimeError('Recording did not start')
            device.foreground()
            device.adb('shell', 'input', 'tap', (x + right) // 2, (y + bottom) // 2)
            if recorder.wait(timeout=13) != 0:
                raise RuntimeError('Recording failed')
            device.foreground()
            device.adb('pull', remote, output)
        finally:
            device.adb('shell', 'rm', '-f', remote, check=False)
    nodes = device.lobby_controls()
    visible = labels(nodes)
    if not any(name == ready and node.get('enabled') == 'true' for name, node in zip(visible, nodes)):
        raise AssertionError(f'{page}: destination control missing or disabled')
    if page == 'history' and not {'关闭', '关闭战绩'}.intersection(visible):
        raise AssertionError('History panel is missing')
    if any(text.startswith(('正在', '读取中')) for text in visible):
        raise AssertionError(f'{page}: loading indicator still visible')
    device.screen(page)
    device.foreground()
    device.adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    time.sleep(.4)
    lobby()
    return inspect(page, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check-video', nargs=2, metavar=('PAGE', 'FILE'))
    parser.add_argument('--out', type=Path, default=Path('out/page-loading'))
    parser.add_argument('--pages', choices=PAGES, nargs='+', default=list(PAGES))
    args = parser.parse_args()
    if args.check_video:
        page, path = args.check_video
        if page not in PAGES:
            parser.error('Unknown page')
        print(inspect(page, path), 'frames checked')
        return
    device.target = device.device()
    version = json.loads(Path('client/version.json').read_text(encoding='utf-8'))['name']
    package = device.adb('shell', 'dumpsys', 'package', device.package)
    if 'versionName=' + version not in package.split():
        raise RuntimeError('Expected installed version ' + version)
    device.out = args.out / ('v' + version)
    device.out.mkdir(parents=True, exist_ok=True)
    for page in args.pages:
        count = record(page, device.out / (page + '.mp4'))
        print(page, count, 'frames checked, returned to lobby', flush=True)


if __name__ == '__main__':
    main()
