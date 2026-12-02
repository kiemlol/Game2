"""Reconcile a retained upstream snapshot with assets in the current build."""
import argparse,csv,hashlib,json
from pathlib import Path
p=argparse.ArgumentParser(); p.add_argument('snapshot',type=Path); args=p.parse_args()
root=Path(__file__).resolve().parent.parent
report=json.loads((args.snapshot/'asset-report.json').read_text())
manifest=json.loads((args.snapshot/'original/asset-manifest.json').read_text())
versions=json.loads((args.snapshot/'original/asset-versions.json').read_text())
old=json.loads((root/'asset-inventory.json').read_text())
rows={r['path']:r for r in old['assets']}
for fetched in report['assets']:
    path=fetched['path']; row=rows.setdefault(path,{'path':path,'urls':[],'where_used':[]})
    row.update({k:v for k,v in fetched.items() if k not in ('url','path','reason','declared_size','client_sha256_prefix','size_verified','version_verified')})
    row['source_url']=fetched['url']; row['urls']=[fetched['url']]
    row['where_used']=['2026-12-02 game.js ASSET_MANIFEST']
for path,row in rows.items():
    row['required_by_asset_manifest']=path in manifest
    row['declared_size']=manifest.get(path)
    if path in versions: row['client_version_sha256_prefix']=versions[path]
    target=root/'dist'/path
    if target.is_file():
        digest=hashlib.sha256(target.read_bytes()).hexdigest()
        row.update(status='downloaded',bytes=target.stat().st_size,sha256=digest)
        if path in manifest:
            assert row['bytes']==manifest[path],path+' size mismatch'
            assert digest.startswith(versions[path]),path+' digest mismatch'
    elif row.get('status')=='downloaded':
        
        if path in report['removed']: row.update(status='removed-upstream')
        else: raise RuntimeError('Missing integrated asset '+path)
summary={'inspection_date':'2026-12-02','upstream_bundle':report['current_bundle']['path'],
         'upstream_bundle_sha256':report['current_bundle']['sha256'],'manifest_count':len(manifest),
         'downloaded':sum(r.get('status')=='downloaded' for r in rows.values()),
         'manifest_verified':sum(p in manifest and r.get('status')=='downloaded' for p,r in rows.items()),
         'source_missing':sum(r.get('status')=='source-missing' for r in rows.values())}
updated={**old,'current_snapshot':summary,'assets':sorted(rows.values(),key=lambda x:x['path'])}
(root/'asset-inventory.json').write_text(json.dumps(updated,ensure_ascii=False,indent=2)+'\n')
with (root/'asset-inventory.csv').open('w',newline='') as out:
    fields=['path','status','required_by_asset_manifest','bytes','declared_size','sha256','source_url','http_status']
    writer=csv.DictWriter(out,fieldnames=fields,extrasaction='ignore');writer.writeheader();writer.writerows(updated['assets'])
print(json.dumps(summary))
