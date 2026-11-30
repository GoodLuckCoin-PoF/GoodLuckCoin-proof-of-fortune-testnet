import sys,re
from pathlib import Path
m,s,port,old=sys.argv[1:]
mp,sp=Path(m),Path(s)
a,b=mp.read_text(),sp.read_text()
assert re.search(r'"6"\s+127\.0\.0\.1:'+old+r'\s*;',a), 'Old Stage 2.7 route missing'
assert re.search(r'default\s+127\.0\.0\.1:'+old+r'\s*;',a), 'Unexpected primary route'
assert a.count('}')==1 and not re.search(r'"7"\s+',a), 'Unexpected map'
assert '/stage28-preview' not in b and b.count('location = /stage25-preview {')==1
a=a.replace('}',f'    "7" 127.0.0.1:{port};\n}}')
b=b.replace('location = /stage25-preview {','''location = /stage28-preview {
        add_header Set-Cookie "glc_stage25=7; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800" always;
        add_header Cache-Control "no-store" always;
        return 303 /;
    }
    location = /stage25-preview {''',1)
mp.write_text(a);sp.write_text(b)
