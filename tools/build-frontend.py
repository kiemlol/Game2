#!/usr/bin/env python3
"""Build the independent frontend from its retained, unmodified public snapshot."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote
import argparse
import hashlib
import json
import re
import shutil
import subprocess

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--snapshot', type=Path, default=root / 'source/frontend')
parser.add_argument('--dist', type=Path, default=root / 'dist')
arguments = parser.parse_args()
source = arguments.snapshot.resolve()
dist = arguments.dist.resolve()
frontend = root / 'frontend'
if not (source / 'index.html').is_file():
    raise SystemExit('Missing retained frontend source. Supply --snapshot with the original HTML and runtime files.')
dist.mkdir(parents=True, exist_ok=True)

excluded = {'runtime-config.js', 'vendor/supabase.js', 'src/website/chuyen-trang-chu.31b205e06c13.js'}
resources = json.loads((source / 'frontend-resources.json').read_text())
for entry in resources:
    if entry.get('status') != 'downloaded':
        continue
    relative = entry['path']
    if relative in excluded or re.fullmatch(r'src/game\.[a-f0-9]+\.js', relative):
        continue
    path = source / relative
    if path.is_file():
        target = dist / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)

bundles = list((source / 'src').glob('game.*.js'))
if len(bundles) != 1:
    raise SystemExit('Expected one retained original game bundle.')
original = bundles[0]
code = original.read_text()
old_constructor = 'url:(n.supabaseUrl||"").trim(),anonKey:(n.supabaseAnonKey||"").trim(),'
if code.count(old_constructor) != 1:
    raise SystemExit('Net constructor changed. Review the new bundle before patching.')
code = code.replace(old_constructor, 'url:location.origin,anonKey:"",', 1)
start = code.index('t.init=function(){if(t.client)return!0;')
end = code.index(';var r={"Invalid login credentials"', start)
code = code[:start] + 't.init=function(){if(t.client)return!0;var a=window.PNTT_LOCAL_BACKEND;if(!a||!a.client)throw new Error("Thiếu kết nối máy chủ riêng.");return t.client=a.client,t.online=!0,!0}' + code[end:]
guest_count = code.count('pntt.guest.v1')
if guest_count != 1:
    raise SystemExit('Guest storage key changed. Review session isolation.')
code = code.replace('pntt.guest.v1', 'pntt.independent.guest.v1')
code = code.replace('players.phamnhan.game', 'players.local')
if 'window.supabase' in code or 'pntt_session_v1' in code:
    raise SystemExit('A legacy authentication initializer remains.')
quiz_patches = [
 ('t.recordBachKhoaAnswer(!0)', 't.recordBachKhoaAnswer(!0,o.question,e)'),
 ('n.cmd("quest.bachKhoaAnswer",{correct:!0})', 'n.cmd("quest.bachKhoaAnswer",{correct:!0,question:t[1],answer:t[2]})'),
]
for before, after in quiz_patches:
    if code.count(before) != 1:
        raise SystemExit('Quiz protocol anchor changed: ' + before)
    code = code.replace(before, after, 1)
# Keep the original image quality, but do not classify active auto movement/combat as idle.
activity = 'o.activeGameplay=function(){var w=e.SceneWorld,p=w&&w.player;return!!(p&&!p.downed&&!document.hidden&&((p.path&&p.path.length)||["walk","run","attack","cast" ].indexOf(p.state)>=0))},'
quality_patches = [
 ('o.idle=function(t){if(M())return!1;', activity + 'o.idle=function(t){if(M()||o.activeGameplay())return!1;'),
 ('o.lowPower=function(t){return!(!o.lowPowerOn||M())', 'o.lowPower=function(t){return!(!o.lowPowerOn||M()||o.activeGameplay())'),
]
for before, after in quality_patches:
    if code.count(before) != 1:
        raise SystemExit('Quality activity anchor changed: ' + before)
    code = code.replace(before, after, 1)
code_digest = hashlib.sha256(code.encode()).hexdigest()
bundle_path = 'src/game.independent.' + code_digest[:12] + '.js'
(dist / bundle_path).parent.mkdir(parents=True, exist_ok=True)
for stale in (dist / 'src').glob('game.*.js'):
    stale.unlink()
(dist / bundle_path).write_text(code)
subprocess.run(["node", "--check", str(dist / bundle_path)], check=True, capture_output=True, text=True)
for relative in excluded:
    path = dist / relative
    if path.is_file():
        path.unlink()
for name in ['runtime-config.js', 'auth-adapter.js', 'mobile-viewport.js']:
    relative = name if name == 'runtime-config.js' else 'src/' + name
    shutil.copy2(frontend / name, dist / relative)
shutil.copy2(frontend / 'mobile-viewport.css', dist / 'styles/mobile-viewport.css')
shutil.copy2(frontend / 'quen-mat-khau.html', dist / 'quen-mat-khau.html')

html = (source / 'index.html').read_text()
html, removed_redirects = re.subn(r'<script src="src/website/chuyen-trang-chu\.[^"]+\.js"></script>\s*', '', html, count=1)
if removed_redirects != 1:
    raise SystemExit('Original domain redirect tag changed.')
html, changed_vendor = re.subn(r'<script src="vendor/supabase\.js[^\"]*"></script>', '<script src="src/auth-adapter.js?v=independent-20261202"></script>', html, count=1)
if changed_vendor != 1:
    raise SystemExit('Authentication script tag changed.')
html = re.sub(r'src="runtime-config\.js[^\"]*"', 'src="runtime-config.js?v=independent-20261202"', html, count=1)
html = html.replace('src="' + str(original.relative_to(source)) + '"', 'src="' + bundle_path + '"', 1)
html = html.replace('</head>', '<link rel="stylesheet" href="styles/mobile-viewport.css?v=1">\n</head>', 1)
section = '<section class="cd-than hidden" data-nhom-than="hinh-anh">'
if html.count(section) != 1:
    raise SystemExit('Display settings section changed. Review the mobile fullscreen insertion.')
fullscreen = '''
              <div class="cd-dong" id="fullscreen-row" hidden>
                <button id="menu-fullscreen" class="cd-nut" type="button" aria-pressed="false">Toàn màn hình</button>
                <span id="fullscreen-status" role="status"></span>
              </div>'''
html = html.replace(section, section + fullscreen, 1)
html = html.replace('<script src="' + bundle_path + '">', '<script src="src/mobile-viewport.js?v=1"></script>\n<script src="' + bundle_path + '">', 1)
html = html.replace('https://tutienpixel.online/quen-mat-khau.html', '/quen-mat-khau.html')
html = html.replace('https://tutienpixel.online/', '/')
(dist / 'index.html').write_text(html)

class ResourceParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []
    def handle_starttag(self, tag, attributes):
        fields = dict(attributes)
        address = fields.get('src') if tag in {'script', 'img'} else fields.get('href') if tag == 'link' and fields.get('rel') in {'stylesheet', 'manifest', 'icon', 'apple-touch-icon'} else None
        if address and not urlsplit(address).scheme:
            self.paths.append(unquote(urlsplit(address).path).lstrip('/'))

parsed = ResourceParser()
parsed.feed(html)
missing = sorted({path for path in parsed.paths if not (dist / path).is_file()})
if missing:
    raise SystemExit('Missing frontend HTML dependencies: ' + ', '.join(missing))
forbidden_hosts = ['qrheujgqeplgozswcsun.supabase.co', 'game.tutien2d.online', 'ws.tutien2d.online', 'sb_publishable_v4IGMcr9d15bJCrzq83itw_JfwhpjcZ']
active_files = [dist / bundle_path, dist / 'runtime-config.js', dist / 'src/auth-adapter.js', dist / 'index.html']
for path in active_files:
    if any(host in path.read_text() for host in forbidden_hosts):
        raise SystemExit('An original backend connection remains in ' + str(path))
report = {
    'snapshot_bundle': str(original.relative_to(source)),
    'snapshot_sha256': hashlib.sha256(original.read_bytes()).hexdigest(),
    'independent_bundle': bundle_path,
    'independent_sha256': code_digest,
    'html_sha256': hashlib.sha256(html.encode()).hexdigest(),
    'local_html_resources': len(parsed.paths),
    'missing_html_resources': missing,
    'backend': 'same-origin Node server, original SDK initialization removed',
    'session_key': 'tutien-independent-session-v1',
    'guest_key': 'pntt.independent.guest.v1',
    'mobile_viewport_preserved': True,
}
(root / 'reports').mkdir(exist_ok=True)
(root / 'reports/frontend-independent-20261202.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
