#!/usr/bin/env python3
"""One-time smoke test for the empty test workspace, before bootstrap.

Uses a random one-off principal and generated media. No source studio files.
Only that principal's records may be cleaned up. Never run on a live library.
"""
from pathlib import Path
import hashlib
import os
import secrets
import socket
import subprocess
import tempfile
import time
import requests
import yaml

ROOT = Path("/data/zhangxuetan/folio")
BASE = 'https://note-test.patch-x.cn'
CONFIG = ROOT / 'shared/secrets/test.yaml'
assert os.getuid() == 0 and (ROOT/'.folio').exists()
cfg = yaml.safe_load(CONFIG.read_bytes())
assert cfg['schema']=='folio_test' and cfg['tos']['prefix']=='folio/test/'
p = cfg['postgres']

def sql(stmt):
    env = dict(os.environ, PGHOST=str(p['host']),PGPORT=str(p['port']),PGUSER=p['username'],
        PGPASSWORD=p['password'],PGDATABASE=p['database'],PGSSLMODE=p['ssl'])
    op = subprocess.run(['psql','-XAtqw','-v','ON_ERROR_STOP=1'],
          input=stmt,text=True,capture_output=True,env=env)
    if op.returncode:
        raise RuntimeError('isolated database check failed')
    return op.stdout.strip()

if sql('select count(*) from folio_test.folio_users') != '0':
    raise SystemExit('Not an empty Folio test environment; refusing to bootstrap a test user')
test_login='qa'+secrets.token_hex(10)
initial=secrets.token_urlsafe(28)
test_pass=secrets.token_urlsafe(28)
# Go through the real HTTPS vhost (with hostname and CA verification) on the local server.
original = socket.getaddrinfo
def local_edge(host, *args, **kwargs):
    return original("127.0.0.1" if host=='note-test.patch-x.cn' else host,*args,**kwargs)
socket.getaddrinfo=local_edge
s=requests.Session()
s.trust_env=False
s.headers.update({'X-Folio':'1','Origin':BASE})
def request(method,path,code=200,**kwargs):
    res=s.request(method,BASE+'/folio/api/v1'+path,timeout=50,allow_redirects=False,**kwargs)
    if res.status_code!=code:
        raise RuntimeError(f'{method} {path.split("?")[0]} -> {res.status_code} expected {code}')
    return res

def post(path,data=None):
    return request("POST",path,json=data).json()

def upload(f):
    buf=f.read_bytes()
    ticket=post('/uploads',dict(name=f.name,bytes=len(buf),digest=hashlib.sha256(buf).hexdigest()))
    assert 'id' in ticket
    url='/uploads/'+ticket['id']
    request('PUT',url+'/parts/1',data=buf)
    assert request('GET',url).json()['parts']==[1]
    result=post(url+'/finish')
    assert result['state']=='done'
    fpath='/assets/'+result['asset']
    r=request("GET",fpath+'/original')
    assert r.content==buf
    return result['asset']

def smoke():
    request('GET','/catalog',401)
    assert post('/login',dict(account=test_login,password=initial))['mustChange']
    request('GET','/catalog',403)
    post('/me/password',dict(current=initial,password=test_pass))
    assert not request("GET","/me").json()['mustChange']
    print("HTTPS login and mandatory change OK")
    with tempfile.TemporaryDirectory() as d:
        for name,src,opts in [
            ('test.png','color=c=teal:s=400x250',['-frames:v','1','-update','1']),
            ('test.wav','sine=frequency=250:duration=2',['-af','volume=0.01']),
            ('test.mp4','testsrc2=size=320x180:duration=2',['-c:v','libx264'])]:
            f=Path(d)/name
            subprocess.run(['ffmpeg','-v','error','-nostdin','-threads','1','-filter_threads','1',
                             '-f','lavfi','-i',src,*opts,'-threads','1',str(f)],check=True)
            upload(f)
            print(name, "uploaded and bytes verified")
    until=time.monotonic()+95
    while True:
        items=request("GET","/assets").json()['items']
        if not any(a["state"]=="queued" for a in items) or time.monotonic()>=until:
            break
        time.sleep(2)
    assert len(items)==3
    for a in items:
        print(a['kind'],a['state'],a['variants'])
        assert a['state']=='ready'
        base='/assets/'+a['id']+'/view/'
        if a['kind'] in ('video','image'):
            assert request("GET",base+'thumb').content.startswith(bytes.fromhex('ffd8'))
        if a['kind']=='audio':
            assert len(request('GET',base+'peaks').json())==1024
        assert len(request("GET",base+"preview",206,headers={'Range':'bytes=10-67'}).content)==58
    print("Protected thumbnails, waveform and range requests OK")

def cleanup():
    uid=sql(f"select id from folio_test.folio_users where account='{test_login}'")
    if len(uid)!=32 or not all(c in 'abcdef0123456789' for c in uid):
        raise RuntimeError("Unable to identify ephemeral user")
    items=request('GET','/assets').json()['items']
    ids=[a['id'] for a in items if a['owner']==uid]
    if ids:
        post('/batch',{'action':'trash','ids':ids})
        post('/trash',{'action':'purge','confirm':True,'ids':ids})
    for _ in range(45):
        count=sql('select count(*) from folio_test.folio_jobs')
        if count=='0':
            break
        time.sleep(1)
    if count!='0':
        raise RuntimeError("Check media cleanup queue")
    # This routine can never remove an administrator outside this one QA run.
    sql(f"""BEGIN;
    DELETE FROM folio_test.folio_activity_logs WHERE user_id='{uid}';
    DELETE FROM folio_test.folio_uploads WHERE user_id='{uid}' AND state='done';
    DELETE FROM folio_test.folio_users WHERE id='{uid}' AND account='{test_login}';
    COMMIT;""")
    print("Transient test data cleanup OK")

if __name__=='__main__':
    subprocess.run(['runuser','-u','folio','--',str(ROOT/'current/bin/folio'),'bootstrap',
                    '-config',str(CONFIG),'-name','QA','-account',test_login],
                    text=True,input=initial+'\n',check=True)
    try:
        smoke()
    finally:
        cleanup()
