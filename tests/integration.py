"""Run against an isolated Taiga instance with PostgreSQL and demo enabled."""
import argparse
import base64
import csv
import http.cookiejar
import io
import json
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener

ORIGIN = "http://127.0.0.1:8080"
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCioAAAAASUVORK5CYII=")
COUNT = 0


def check(condition, title):
    global COUNT
    if not condition:
        raise AssertionError(title)
    COUNT += 1
    print(f"PASS {title}", flush=True)


class Client:
    def __init__(self):
        self.opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def request(self, path, status=200, method="GET", body=None, raw=None, headers=None, client_header=True):
        headers = dict(headers or {})
        if method != "GET" and client_header:
            headers["X-Taiga-Client"] = "1"
        if body is not None:
            raw = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        request = Request(ORIGIN + path, method=method, data=raw, headers=headers)
        try:
            response = self.opener.open(request,timeout=20)
        except HTTPError as error:
            response = error
        with response:
            content = response.read()
            if response.code != status:
                raise AssertionError(f"{method} {path}: expected {status}, got {response.code}: {content[:1000]!r}")
            if "json" in response.headers.get("Content-Type","") and content:
                return json.loads(content)
            return content

    def send(self,path,key,readings,at=None,status=202):
        return self.request(path+"/telemetry",status,"POST",{"at":at,"readings":readings},headers={"X-Device-Key":key})


def utc(delta=0):
    return (datetime.now(timezone.utc)+timedelta(seconds=delta)).isoformat()


def multipart(fields, photo):
    boundary="Taiga"+uuid.uuid4().hex
    parts=[]
    for name,value in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="photos"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n'.encode()+photo+b'\r\n')
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts),{"Content-Type":f"multipart/form-data; boundary={boundary}"}


class PollSource(BaseHTTPRequestHandler):
    enabled=True
    count=0

    def log_message(self,*args):
        return

    def do_GET(self):
        if self.path!="/telemetry":
            self.send_error(404)
            return
        if not type(self).enabled:
            self.send_error(503)
            return
        type(self).count+=1
        body=json.dumps({"at":utc(),"readings":[{"sensorId":"canopy-t","value":24.6}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def eventually(fn,seconds=25):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if result:=fn():
            return result
        time.sleep(1)
    return False


def main():
    global ORIGIN
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url",default=ORIGIN)
    parser.add_argument("--poll-host",help="RFC1918 IPv4 on the test host, reachable by the API")
    parser.add_argument("--station",default="it-"+uuid.uuid4().hex[:8])
    args=parser.parse_args()
    ORIGIN=args.url.rstrip("/")
    admin,password=os.environ.get("TAIGA_ADMIN_USER","admin"),os.environ["TAIGA_ADMIN_PASSWORD"]
    real="/api/stations/"+args.station
    admin_path="/api/admin/stations/"+args.station
    anon,owner,observer,demo=Client(),Client(),Client(),Client()

    check(anon.request("/health/live")["status"]=="ok" and anon.request("/health/ready")["status"]=="ok","health and migrated PostgreSQL")
    schema=anon.request("/api/openapi/v1.json")
    check(any(p["name"]=="X-Device-Key" for p in schema["paths"]["/api/stations/{id}/telemetry"]["post"]["parameters"]),"OpenAPI describes the device key header")
    check(b"Swagger UI" in anon.request("/api/docs/index.html"),"local Swagger UI")
    anon.request("/api/stations",401)
    anon.request("/api/auth/login",403,"POST",{"username":admin,"password":password},client_header=False)
    owner.request("/api/auth/login",401,"POST",{"username":admin,"password":"bad password"})
    check(owner.request("/api/auth/login",200,"POST",{"username":admin,"password":password})["role"]=="admin","admin authentication, session, CSRF header")
    station={"id":args.station,"name":"Лабораторная станция","location":"Аквариум · таёжный биотоп","pollUrl":None,"pollSeconds":10,
             "staleSeconds":180,"retentionDays":365,"heatCapacity":4186,"density":1}
    key=owner.request("/api/admin/stations",201,"POST",station)["deviceKey"]
    check(len(key)==64 and owner.request(admin_path)["station"]["id"]==args.station,"station registration and unique device key")
    definitions={
        "canopy-t":("Верхний ярус","canopy","temperature","°C",None,0,50),
        "canopy-h":("Верхний ярус","canopy","humidity","%",None,20,90),
        "moss-t":("Моховой ярус","moss","temperature","°C","tank-air",0,50),
        "moss-h":("Моховой ярус","moss","humidity","%",None,20,90),
        "stale-t":("Прибрежная зона","water","temperature","°C",None,0,50),
        "dry-h":("Прибрежная зона","water","humidity","%",None,20,90),
        "in-t":("Вход контура","","temperature","°C","coolant-in",0,50),
        "out-t":("Выход контура","","temperature","°C","coolant-out",0,50),
        "flow":("Расход теплоносителя","","flow","L/min","coolant-flow",0,10),
        "pump":("Насос","","state","bool",None,0,1),
        "offline":("Запасной датчик","","temperature","°C",None,0,50),
    }
    for sensor,(name,zone,metric,unit,role,minimum,maximum) in definitions.items():
        owner.request(admin_path+"/sensors/"+sensor,204,"PUT",dict(id=sensor,name=name,location="Аквариум",zone=zone,
            metric=metric,unit=unit,role=role,minimum=minimum,maximum=maximum,enabled=True))
    owner.request(admin_path+"/equipment/pump",204,"PUT",dict(id="pump",name="Насос",kind="pump",sensorId="pump"))
    owner.request(admin_path+"/equipment/reservoir",204,"PUT",dict(id="reservoir",name="Резервуар",kind="reservoir",sensorId=None))
    check(owner.request(real+"/summary")["online"] is False,"missing readings and offline status on a new station")
    values={"canopy-t":26,"canopy-h":74,"moss-t":24,"moss-h":104,"in-t":17,"out-t":19,"flow":.6,"pump":0,"dry-h":None}
    readings=[{"sensorId":k,"value":v,"valid":k!="dry-h"} for k,v in values.items()]
    at=utc(-3)
    anon.send(real,"wrong",readings,at,401)
    anon.send("/api/stations/demo",key,readings,at,401)
    anon.send(real,key,readings+[{"sensorId":"unknown","value":1}],at,400)
    check(anon.send(real,key,readings,at)["accepted"]==len(readings),"atomic packet validation and protected POST")
    check(anon.send(real,key,readings,at)["accepted"]==0,"idempotent timestamp retry")
    anon.send(real,key,[{"sensorId":"stale-t","value":20}],utc(-360))
    summary=owner.request(real+"/summary")
    states={item["sensor"]["id"]:item["status"] for item in summary["current"]}
    check(summary["online"] and [states[k] for k in ("moss-h","dry-h","stale-t","offline")]==["range","error","stale","missing"],"sensor range, error, stale and missing states")
    check(summary["temperature"]["average"]==25 and summary["humidity"]["average"]==74 and summary["gradient"]==2,"current statistics use valid recent measurements")
    check(abs(summary["zones"][0]["dew"]-21.01)<.3 and abs(summary["cooling"]["watts"]-83.72)<.001,"dew point and cooling power")
    equipment={e["item"]["id"]:e["status"] for e in summary["equipment"]}
    check(equipment=={"pump":"off","reservoir":"missing"},"measured zero is distinct from missing equipment data")

    username="observer-"+uuid.uuid4().hex[:7]
    observer_password="taiga-test-observer-password"
    account={"username":username,"password":observer_password,"role":"observer","enabled":True}
    user_id=owner.request("/api/admin/users",201,"POST",account)["id"]
    observer.request("/api/auth/login",200,"POST",account)
    observer.request("/api/admin/users",403)
    check(observer.request(real+"/summary")["station"]["id"]==args.station,"observer read permission and denied administration")
    demo.request("/api/auth/demo",200,"POST")
    demo.request(real+"/summary",404)
    demo.request("/api/stations/demo/observations",403,"POST")
    check([s["id"] for s in demo.request("/api/stations")]==["demo"],"demo session isolated from real stations")
    stamp=utc(-30)
    role=owner.request("/api/auth/me")["role"]
    blob,headers=multipart({"title":"Приёмочный осмотр мха","category":"moss","notes":"Снимок из интеграционного сценария.","at":stamp},PNG)
    entry=observer.request(real+"/observations",201,"POST",raw=blob,headers=headers)
    journal=observer.request(real+"/observations")
    photo=journal[0]["photoIds"][0]
    check(role=="admin" and journal[0]["id"]==entry["id"] and observer.request(real+"/photos/"+photo)==PNG,"observer creates journal entry with photo")
    demo.request(real+"/photos/"+photo,404)
    check(True,"photo access follows station visibility")
    filter_="?"+urlencode({"from":utc(-1200),"to":utc(30),"bucket":"5m","sensors":"canopy-t,moss-t,moss-h"})
    chart=observer.request(real+"/history"+filter_)
    check(len(chart["series"])==3 and chart["events"][0]["id"]==entry["id"] and next(s for s in chart["stats"] if s["id"]=="moss-h")["average"] is None,
          "historical aggregation, valid statistics and journal markers")
    check(any(p["id"]=="canopy-t" for p in observer.request(real+"/daily"+filter_+"&timezone=Asia/Dubai")),"hour-of-day profile with IANA timezone")
    cool=observer.request(real+"/cooling"+filter_)
    check(any(abs(p["watts"]-83.72)<.001 for p in cool["points"] if p["watts"] is not None),"historical cooling efficiency uses aligned samples")
    csv_rows=list(csv.DictReader(io.StringIO(observer.request(real+"/export/csv"+filter_).decode("utf-8-sig"))))
    json_rows=observer.request(real+"/export/json"+filter_)
    check(len(csv_rows)==len(json_rows)==3 and next(row for row in json_rows if row["sensorId"]=="moss-h")["valid"] is False,"CSV and JSON export preserve raw quality")
    camera={"name":"Test MJPEG","protocol":"mjpeg","sourceUrl":"http://192.168.10.24/stream","gatewayUrl":None}
    camera_id=owner.request(admin_path+"/cameras",201,"POST",camera)["id"]
    owner.request(admin_path+"/cameras/"+camera_id,204,"PUT",dict(camera,name="Test Camera"))
    check(observer.request(real+"/summary")["cameras"][0]["name"]=="Test Camera","camera registration and edit")
    owner.request(admin_path+"/cameras/"+camera_id,204,"DELETE")
    rotated=owner.request(admin_path+"/key",200,"POST")["deviceKey"]
    anon.send(real,key,readings,status=401)
    check(anon.send(real,rotated,readings)["accepted"]==len(readings),"device key rotation invalidates original key")
    owner.request("/api/admin/users/"+user_id,204,"PUT",dict(account,enabled=False))
    observer.request(real+"/summary",401)
    check(any(r["event"]=="sensor-quality" for r in owner.request("/api/admin/log")),"account disable invalidates its session and sensor errors are logged")
    if args.poll_host:
        with ThreadingHTTPServer((args.poll_host,0),PollSource) as local:
            worker=threading.Thread(target=local.serve_forever,daemon=True)
            worker.start()
            station["pollUrl"]=f"http://{args.poll_host}:{local.server_port}/telemetry"
            station["pollSeconds"]=5
            owner.request(admin_path,204,"PUT",station)
            def value_reached():
                current=owner.request(real+"/summary")["current"]
                return next(item["reading"]["value"] for item in current if item["sensor"]["id"]=="canopy-t")==24.6
            try:
                check(eventually(value_reached),"background HTTP GET poll persisted a LAN reading")
                PollSource.enabled=False
                check(eventually(lambda:any(r["event"]=="poll-failed" and r["stationId"]==args.station for r in owner.request("/api/admin/log"))),"polling failure logged")
                PollSource.enabled=True
                check(eventually(lambda:any(r["event"]=="poll-recovered" and r["stationId"]==args.station for r in owner.request("/api/admin/log"))),"polling recovered")
            finally:
                station["pollUrl"]=None
                owner.request(admin_path,204,"PUT",station)
                local.shutdown()
    else:
        print("SKIP hardware-side HTTP polling test (use --poll-host)",flush=True)
    print(f"{COUNT} integration checks passed.",flush=True)


if __name__=="__main__":
    main()
