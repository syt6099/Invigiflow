"""Simulate both public HTTPS origins in Chromium, using only a local test server."""
import http.client
import mimetypes
import os
from pathlib import Path
import re
import secrets
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

base = os.environ.get("INVIGIFLOW_TEST_URL", "http://127.0.0.1:5397")
if not re.fullmatch(r"http://127\.0\.0\.1:\d+", base):
    raise ValueError("Only run on a local test site")
root = Path(__file__).resolve().parents[2]
pages = "https://syt6099.github.io/Invigiflow/"
service = "https://invigiflow.onrender.com"
unavailable = True
events = []
blocked = []

def simulate(route):
    req = route.request
    url = urlsplit(req.url)
    events.append((req.method, url.netloc, url.path))
    if req.url.startswith(pages) and req.method == 'GET':
        relative = url.path.removeprefix("/Invigiflow/") or "index.html"
        file = root / relative
        if file.parent == root and file.is_file() and file.suffix in ['.js','.css','.html','.svg']:
            return route.fulfill(path=str(file),content_type=mimetypes.guess_type(str(file))[0])
    if req.url.startswith(service + '/'):
        if unavailable:
            return route.fulfill(status=404,body="Cannot GET this page",content_type='text/html')
        conn = http.client.HTTPConnection('127.0.0.1',urlsplit(base).port,timeout=10)
        headers = {k:v for k,v in req.all_headers().items()
                   if k in ('x-invigiflow','x-workspace-owner','origin','sec-fetch-site','content-type','cookie')}
        conn.request(req.method,url.path,body=req.post_data_buffer,headers=headers)
        response = conn.getresponse()
        data = response.read()
        headers = {k.lower():v for k,v in response.getheaders()
                   if k.lower() not in ('transfer-encoding','connection','keep-alive','content-length')}
        conn.close()
        return route.fulfill(status=response.status,headers=headers,body=data)
    blocked.append((req.method,url.netloc,url.path))
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    context = browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    context.route("**/*",simulate)
    page = context.new_page()
    page.set_default_timeout(8000)
    page.goto(pages + 'login.html?next=ignored#ignored')
    expect(page.get_by_role("button",name="Try again")).to_be_visible()
    expect(page.locator('#login-password')).not_to_be_visible()
    assert not any(e[0]!='GET' for e in events)
    unavailable = False
    page.get_by_role("button",name="Try again").click()
    expect(page).to_have_url(service + '/login.html')
    expect(page.locator('#login-form')).to_be_visible()
    for start, target in [('', 'login'),('forgot-password.html','forgot-password'),('signup.html','signup')]:
        page.goto(pages + start)
        expect(page).to_have_url(service + '/' + target + '.html')
        expect(page.locator('form')).to_be_visible()
    email = secrets.token_hex(8) + '@example.test'
    password = secrets.token_hex(15)
    page.fill('#signup-username','Test user')
    page.fill('#signup-email',email)
    page.fill('#signup-password',password)
    page.fill('#signup-confirm',password)
    page.click('button[type=submit]')
    expect(page.locator('#login-form')).to_be_visible()
    page.goto(pages + 'login.html')
    expect(page).to_have_url(service + '/login.html')
    page.fill('#login-email',email)
    page.fill('#login-password',password)
    page.click('button[type=submit]')
    expect(page.locator('#welcome-msg')).to_contain_text('Test user')
    assert not blocked, blocked
    assert all(host=='invigiflow.onrender.com' for method,host,_ in events if method!='GET')
    assert ('POST','invigiflow.onrender.com','/api/auth/login') in events
    assert all(not path.startswith('/api/') for _,host,path in events if host=='syt6099.github.io')
    print("Pages subpath, 404 and retry, redirects, signup, login, cookie session and zero Pages API calls passed")
    browser.close()
