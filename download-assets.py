"""Mirror only asset URLs declared by the original client and its manifest."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, unquote, quote
import collections
import csv
import hashlib
import json
import re
import subprocess

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
INSPECTION = Path('/workspace/tutienpixel-inspection')
ORIGIN = 'https://tutienpixel.online/'
SUFFIX = re.compile(r'\.(?:png|webp|jpe?g|gif|mp3|ogg|wav|ttf|otf|woff2?|fnt|json|atlas|svg)(?:[?#]|$)', re.I)
records = {}
previous_inventory = ROOT / 'asset-inventory.json'
previous_records = {record['path']: record for record in json.loads(previous_inventory.read_text()).get('assets', [])} if previous_inventory.exists() else {}


def declare(reference, source, required=False, declared_size=None, base=ORIGIN):
    if not isinstance(reference, str):
        return
    reference = reference.strip().strip('"\'')
    url = urljoin(base, reference)
    parsed = urlsplit(url)
    if parsed.netloc != urlsplit(ORIGIN).netloc or not SUFFIX.search(parsed.path):
        return
    relative = unquote(parsed.path).lstrip('/')
    if not relative.startswith(('assets/', 'landing-assets/')) or '..' in Path(relative).parts:
        return
    record = records.setdefault(relative, {'path': relative, 'urls': [], 'where_used': [], 'required_by_asset_manifest': False, 'declared_size': None})
    if url not in record['urls']:
        record['urls'].append(url)
    if source not in record['where_used'] and len(record['where_used']) < 30:
        record['where_used'].append(source)
    record['required_by_asset_manifest'] |= required
    if declared_size is not None:
        record['declared_size'] = declared_size

class AssetsHTML(HTMLParser):
    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        for key in ('src', 'href', 'poster', 'content'):
            if data.get(key): declare(data[key], f'index.html {tag}[{key}] line {self.getpos()[0]}')
        if data.get('srcset'):
            for entry in data['srcset'].split(','): declare(entry.strip().split()[0], 'index.html srcset')

source = (INSPECTION / 'game.js').read_text()
marker = source.index('__ns_.ASSET_MANIFEST = ')
manifest = json.JSONDecoder().raw_decode(source[source.index('{', marker):])[0]
version_marker = source.index('__ns_.ASSET_VERSIONS = ')
versions = json.JSONDecoder().raw_decode(source[source.index('{', version_marker):])[0]
for path, size in manifest.items():
    declare(path, 'game.js ASSET_MANIFEST', True, size)
    if path in versions:
        declare(path + '?v=' + str(versions[path]), 'game.js ASSET_VERSIONS')
        records[path]['client_version_sha256_prefix'] = str(versions[path])

for match in re.finditer(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`''', source):
    value = match.group()[1:-1]
    if len(value) < 1000:
        declare(value.replace('\\/', '/'), f'game.js character-offset {match.start()}')
html = (INSPECTION / 'index.html').read_text()
AssetsHTML().feed(html)
for match in re.finditer(r'url\(\s*([^)]+)\)', html): declare(match.group(1), 'index.html inline CSS')
for file in DIST.rglob('*.css'):
    for match in re.finditer(r'url\(\s*([^)]+)\)', file.read_text()):
        declare(match.group(1), str(file.relative_to(DIST)), base=urljoin(ORIGIN, str(file.relative_to(DIST))))
extra = ROOT / 'extra-asset-urls.json'
if extra.exists():
    for entry in json.loads(extra.read_text()):
        if isinstance(entry, str): declare(entry, 'additional source manifest')
        else: declare(entry['url'], entry.get('where_used', 'additional source manifest'))


def file_digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def content_valid(path, extension):
    data = path.read_bytes()[:256]
    if not data or data.lstrip().lower().startswith((b'<!doctype html', b'<html')): return False
    if extension == '.png': return data.startswith(b'\x89PNG\r\n\x1a\n')
    if extension == '.webp': return data.startswith(b'RIFF') and data[8:12] == b'WEBP'
    if extension in ('.jpg', '.jpeg'): return data.startswith(b'\xff\xd8')
    if extension == '.gif': return data.startswith((b'GIF87a', b'GIF89a'))
    return True

def download(record):
    record = dict(record)
    path = DIST / record['path']
    path.parent.mkdir(parents=True, exist_ok=True)
    expected = record['declared_size']
    if path.exists() and content_valid(path, path.suffix) and (expected is None or path.stat().st_size == expected):
        record.update(status='downloaded', bytes=path.stat().st_size, sha256=file_digest(path), source_url=record['urls'][0], reused=True)
        return record
    previous = previous_records.get(record['path'])
    if previous and previous.get('status') == 'source-missing' and previous.get('http_status') == '404':
        record.update(status='source-missing', http_status='404', source_url=previous['source_url'], error=previous.get('error', 'Original source returned HTTP 404'), reused_observation=True)
        return record
    temporary = path.with_name(path.name + '.partial')
    url = next((url for url in record['urls'] if '?' in url), record['urls'][0])
    result = subprocess.run(['curl', '-sSL', '--fail', '--retry', '1', '--retry-delay', '1', '--connect-timeout', '15', '--max-time', '60', '-w', '%{http_code}', quote(url, safe=':/?&=%@+,-._~'), '-o', str(temporary)], capture_output=True, text=True)
    code = result.stdout[-3:]
    if result.returncode == 0 and temporary.exists() and content_valid(temporary, path.suffix):
        temporary.replace(path)
        record.update(status='downloaded', bytes=path.stat().st_size, sha256=file_digest(path), source_url=url, http_status=code)
        if expected is not None and path.stat().st_size != expected:
            record['size_mismatch'] = {'declared': expected, 'observed': path.stat().st_size}
    else:
        temporary.unlink(missing_ok=True)
        record.update(status='source-missing' if code == '404' else 'download-failed', http_status=code, source_url=url, error=result.stderr[-500:] if result.returncode else 'Server response is not expected asset content')
    return record

results = []
with ThreadPoolExecutor(max_workers=8) as pool:
    pending = {pool.submit(download, record): name for name, record in sorted(records.items(), key=lambda pair: (not pair[1]['required_by_asset_manifest'], pair[0]))}
    for task in as_completed(pending):
        result = task.result()
        results.append(result)
        if len(results) % 100 == 0 or result['status'] != 'downloaded':
            print(f'{len(results)}/{len(records)} {result["status"]} {result["path"]}', flush=True)

summary = {'origin': ORIGIN, 'discovery': 'embedded ASSET_MANIFEST plus literal client references and HTML/CSS asset URLs; no guessed directory requests', 'manifest_assets': len(manifest), 'manifest_declared_bytes': sum(manifest.values()), 'discovered_assets': len(records), 'status_counts': dict(collections.Counter(record['status'] for record in results)), 'downloaded_bytes': sum(record.get('bytes', 0) for record in results), 'required_missing': [record['path'] for record in results if record['required_by_asset_manifest'] and record['status'] != 'downloaded'], 'size_mismatches': [record['path'] for record in results if record.get('size_mismatch')], 'assets': sorted(results, key=lambda record: record['path'])}
for record in summary['assets']:
    prefix = record.get('client_version_sha256_prefix')
    if prefix and record.get('sha256'):
        record['client_version_verified'] = record['sha256'].startswith(prefix)
summary['client_version_verified'] = sum(record.get('client_version_verified') is True for record in summary['assets'])
summary['client_version_mismatches'] = [record['path'] for record in summary['assets'] if record.get('client_version_verified') is False]
(ROOT / 'asset-inventory.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2))
with (ROOT / 'asset-inventory.csv').open('w', newline='') as file:
    writer = csv.writer(file)
    writer.writerow(['path', 'source_url', 'status', 'bytes', 'declared_size', 'sha256', 'where_used'])
    for record in summary['assets']:
        writer.writerow([record['path'], record['source_url'], record['status'], record.get('bytes'), record['declared_size'], record.get('sha256'), ' | '.join(record['where_used'])])
print(json.dumps({key:value for key,value in summary.items() if key not in ('assets', 'required_missing')}, ensure_ascii=False), flush=True)
print('required_missing_count', len(summary['required_missing']), flush=True)
if summary['required_missing']:
    raise SystemExit(1)
