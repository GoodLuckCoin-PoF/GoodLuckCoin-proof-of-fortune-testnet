from pathlib import Path
import sys
source,dest=sys.argv[1:]
s=Path(source).read_text()
anchor=' map.set(primary.vault,primary.port);'
assert s.count(anchor)==1 and 'GLC_STAGE28_PREVIEW_VAULT' not in s, 'Unrecognized bot target file'
s=s.replace(anchor,anchor+'''
 const p28v=env.GLC_STAGE28_PREVIEW_VAULT,p28p=env.GLC_STAGE28_PREVIEW_PORT;
 if(p28v!==undefined||p28p!==undefined){
  if(!/^0:[a-f0-9]{64}$/.test(p28v||'')||!/^\\d{1,5}$/.test(p28p||'')||Number(p28p)<1024||Number(p28p)>65535)throw Error('Invalid preview Vault config');
  if(map.has(p28v)&&map.get(p28v)!==Number(p28p)||[...map].some(([v,p])=>p===Number(p28p)&&v!==p28v))throw Error('Conflicting preview Vault routing');
  map.set(p28v,Number(p28p));
 }
''')
Path(dest).write_text(s)
