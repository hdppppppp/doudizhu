"""Verify installed coin UI on the one existing MuMu安卓设备, against a test server.

Start a backend with an isolated test database, install the matching signed APK,
then run: python android/verify-economy.py --port 18080 --output out/mumu-economy
The script creates a disposable account and restores the prior adb reverse route.
It never creates an emulator, uninstalls an APK, or clears application storage.
"""
import argparse
import json
from pathlib import Path
import re
import secrets
import subprocess
import time
import urllib.error
import urllib.request
from xml.etree import ElementTree
import verify as device

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=18080)
parser.add_argument('--output', type=Path, default=Path('out/mumu-economy'))
args = parser.parse_args()
if not 1024 <= args.port <= 65535:
    parser.error('Use a dedicated local test port')
args.output.mkdir(parents=True, exist_ok=True)
base = 'http://127.0.0.1:' + str(args.port)
token = None

def call(path, body=None):
    request = urllib.request.Request(base + path, method='POST' if body is not None else 'GET',
        data=None if body is None else json.dumps(body).encode(), headers={
            'Content-Type':'application/json', 'X-Rongxia-Economy':'2',
            **({'Authorization':'Bearer ' + token} if token else {})})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=8) as response:
        return json.load(response)

def find(pattern, attribute='text', timeout=18):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        device.foreground()
        raw = device.adb('exec-out','uiautomator','dump','--compressed','/dev/tty',check=False)
        if '<hierarchy' in raw and '</hierarchy>' in raw:
            tree = ElementTree.fromstring(raw[raw.index('<hierarchy'):raw.index('</hierarchy>')+12])
            matches = [n for n in tree.iter('node') if n.get('package') == device.package
                and re.fullmatch(pattern,n.get(attribute) or '')]
            if len(matches) == 1:
                return matches[0]
        time.sleep(.3)
    raise AssertionError('Missing coin control: ' + pattern)

def press(pattern, attribute='text'):
    node = find(pattern,attribute)
    assert node.get('enabled') == 'true', 'Control disabled: ' + pattern
    x1,y1,x2,y2 = map(int,re.findall(r'[0-9]+',node.get('bounds')))
    device.tap_pixels((x1+x2)//2,(y1+y2)//2)

def fill(label,value):
    press(label,'content-desc')
    try:
        device.adb('shell','input','text',value)
    except subprocess.SubprocessError:
        raise RuntimeError('Could not enter disposable test credentials') from None
    if 'mInputShown=true' in device.adb('shell','dumpsys','input_method'):
        device.adb('shell','input','keyevent','KEYCODE_BACK')

def wait_wallet(predicate):
    deadline=time.monotonic()+18
    while time.monotonic()<deadline:
        wallet=call('/v1/wallet')
        if predicate(wallet):
            return wallet
        time.sleep(.25)
    raise AssertionError('Wallet did not reach expected state')

def restart():
    device.before_launch()
    device.adb('shell','am','start','-S','-W','-n',device.package+'/'+device.activity)
    device.pid=device.adb('shell','pidof',device.package)
    assert device.pid.isdigit()
    time.sleep(2)
    device.width,device.height=device.screen('00-launch')
    device.scale=min(device.width/1280,device.height/720)

assert call('/health').get('status') == 'ok'
device.target=device.device()
device.out=args.output
routes=device.adb('reverse','--list').splitlines()
prior=next((line.split()[-1] for line in routes if len(line.split())>=3 and line.split()[-2]=='tcp:8080'),None)
device.adb('reverse','tcp:8080','tcp:'+str(args.port))
try:
    restart()
    username='bean_device_'+secrets.token_hex(4)
    password=secrets.token_hex(12)
    account=call('/v1/auth/register',{'username':username,'password':password})
    token=account['token']
    device.lobby_tap('金豆余额')
    # On a fresh test database an old device session expires, leaving the login form.
    find('登录')
    fill('用户名',username)
    fill('密码',password)
    press('登录')
    find('我的金豆')
    assert wait_wallet(lambda w:w['balance']==10000)['reserved']==0
    device.screen('01-wallet-welcome')
    press(r'每日赠豆 \+2,000')
    find('今日已领取')
    assert wait_wallet(lambda w:w['balance']==12000)['reserved']==0
    device.screen('02-daily-supply')
    purchased = call('/v1/wallet/purchases', {'requestId':'device-recorder', 'productId':'recorder-round', 'quantity':1})
    assert purchased['balance']==11950 and purchased['recorder']['rounds']==1
    press('回大厅')
    device.lobby_tap('经典斗地主')
    find('经典斗地主 · 金豆场')
    press('标准场')
    assert find('开始标准场').get('enabled')=='false'
    device.screen('03-standard-insufficient')
    press('休闲场')
    press('开始休闲场')
    device.wait_for('[Rongxia] live ')
    first=call('/v1/rooms/current')
    assert first['economy']['tierId']=='casual'
    assert first['economy']['economyVersion']==2
    opening=first['economy']['openingBalances']
    assert opening[0]==11950 and all(2000<=n<=20000 for n in opening[1:])
    reserved=min(opening[0],sum(opening[1:]))
    assert wait_wallet(lambda w:w['reserved']==reserved)['balance']==11950
    device.screen('04-coins-table')
    recorded=call('/v1/rooms/current')['game']
    assert recorded['props']['recorderActive'] and recorded['props']['recorder']==0
    assert recorded['props']['recorderSource']=='round'
    assert call('/v1/wallet')['recorder']['rounds']==0
    device.screen('04-recorder-active')
    device.table_tap(104,44)
    device.screen('04-recorder-collapsed')
    device.table_tap(104,44)
    assert call('/v1/rooms/current')['game']['props']['recorder']==0
    device.table_tap(528,692)
    device.screen('04-wallet-details')
    device.table_tap(528,692)
    device.table_tap(1038,44)
    device.lobby_controls()
    assert call('/v1/rooms/current')['game']['gameId']==first['game']['gameId']
    assert call('/v1/wallet')['reserved']==reserved
    restart()
    device.lobby_tap('经典斗地主')
    device.wait_for('[Rongxia] live ')
    assert call('/v1/rooms/current')['game']['gameId']==first['game']['gameId']
    device.screen('05-cold-resume')
    current=call('/v1/rooms/current')
    assert current['economy']['openingBalances']==opening
    assert 'forfeitLoss' not in current['economy']
    try:
        call('/v1/rooms/'+current['roomId']+'/leave',{'gameId':current['game']['gameId'],
            'version':current['game']['version'],'confirmLoss':reserved,'requestId':'removed_forfeit'})
        raise AssertionError('Active paid hand allowed a permanent exit')
    except urllib.error.HTTPError as error:
        assert json.load(error)['error']=='GAME_IN_PROGRESS'
    assert call('/v1/wallet')['balance']==11950
    device.play_live(stay=True)
    result=call('/v1/rooms/current')
    assert result['game']['phase']=='settled'
    settlement=result['economy']['settlement']
    assert settlement['effectiveMultiplier']==result['game']['multiplier']
    assert sum(settlement['deltas'])==0 and settlement['deltas'][0]==settlement['delta']
    assert all(abs(d)<=balance for d,balance in zip(settlement['deltas'],opening))
    wallet=call('/v1/wallet')
    assert wallet['reserved']==0
    assert wallet['balance']==opening[0]+settlement['delta']==settlement['balanceAfter']
    device.screen('07-coins-settlement')
    device.table_tap(472,622)
    device.screen('07-inspect-table')
    device.table_tap(480,416)
    device.screen('07-result-reopened')
    if wallet['balance'] < 2000:
        wallet=call('/v1/wallet/claims/relief',{'requestId':'rematch_relief'})
        time.sleep(1)  # Allow the wallet push to update the rematch button.
    device.table_tap(808,622)
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        next_game=call('/v1/rooms/current')
        if next_game['game']['gameId']!=first['game']['gameId']:
            break
        time.sleep(.2)
    else:
        raise AssertionError('Rematch did not start')
    assert next_game['economy']['openingBalances'][0]==wallet['balance']
    assert call('/v1/wallet')['reserved']==next_game['economy']['reservedAmount']>0
    device.screen('08-rematch-reserved')
    device.play_live(stay=True)
    wait_wallet(lambda w:w['reserved']==0)
    device.table_tap(112,44)
    device.lobby_controls()
    device.lobby_tap('金豆余额')
    find('我的金豆')
    press('刷新记录')
    device.screen('09-final-ledger')
    entries=call('/v1/wallet/entries')['items']
    assert sum(e['kind']=='welcome' for e in entries)==1
    assert sum(e['kind']=='daily' for e in entries)==1
    assert sum(e['kind']=='normal' for e in entries)==2
    assert sum(e['kind']=='forfeit' for e in entries)==0
    before_friend=call('/v1/wallet')['balance']
    friend=call('/v1/rooms',{})
    for _ in range(2):
        call('/v1/rooms/'+friend['roomId']+'/add-bot',{})
    call('/v1/rooms/'+friend['roomId']+'/start',{})
    press('回大厅')
    device.lobby_tap('金豆余额')
    find('我的金豆')
    assert call('/v1/wallet')['balance']==before_friend
    assert call('/v1/wallet')['reserved']==0
    device.screen('10-wallet-during-friend-game')
    call('/v1/rooms/'+friend['roomId']+'/leave',{})
    report={'account':username,'firstGame':first['game']['gameId'],'rematch':next_game['game']['gameId'],
        'settlementDelta':settlement['delta'],'wallet':call('/v1/wallet'),'checks':[
        'initial grant','daily supply','disabled unaffordable tier','reserve before dealing',
        'temporary leave','cold restore','reject active leave','balance caps','normal settlement',
        'single rematch reservation','ledger events','wallet during friend game']}
    (args.output/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    device.save_events('economy')
    print('Coin device checks passed for',username,flush=True)
finally:
    current=device.adb('reverse','--list').splitlines()
    if any(line.split()[-2:]==['tcp:8080','tcp:'+str(args.port)] for line in current):
        if prior:
            device.adb('reverse','tcp:8080',prior)
        else:
            device.adb('reverse','--remove','tcp:8080')
