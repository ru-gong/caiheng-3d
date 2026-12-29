// File-local records only. No generation of feature history or release assumptions.
// PSB & OL format observations: github.com/cadmpeg/cadmpeg/docs/formats (format
// reference only). Parsing code is independent and bounded for untrusted files.
export const NATIVE = /^(.+)\.(asm|prt)(?:\.(\d+))?$/i;
export const fold = s => s.normalize('NFC').toLowerCase();
const utf = new TextDecoder('utf-8',{fatal:true});
const MAX_BLOCK = 16 * 1024 * 1024;
const wanted=/^(?:NeuAsmSld|NeuPrtSld|CGFPersistTable|CGFMappingTable|LargeText|BasicText|VisibGeom|THMB_IMG_MAIN|ND:0:UnitSystemDef_L03:1|ND:0:Model_L05_PX:1|NEXT_TOC_ENTRY)$/;
export function isNative(file) {
  return NATIVE.test(typeof file === 'string' ? file : file?.name || '');
}

export function binary(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i,i+8192));
  return result;
}
function textField(s) {
  if (s.startsWith('\xe8') && s.charCodeAt(1)>191) s=s.slice(1);
  if (!s || s.length>256 || /[\x00-\x1f\x7f]/.test(s)) return '';
  try {
    const value=utf.decode(Uint8Array.from(s,c=>c.charCodeAt(0))).trim();
    return /[\u202a-\u202e\u2066-\u2069]/.test(value) ? '' : value;
  } catch { return ''; }
}
async function region(file,offset,length) {
  if (!(Number.isSafeInteger(offset) && offset>=0 && length>0 && length<=MAX_BLOCK))
    return new Uint8Array();
  return new Uint8Array(await file.slice(offset,offset+length).arrayBuffer());
}

// Some saved thumbnails are stored as non-block-mode 16-bit .Z data.
// The output and dictionary are bounded. Unsupported encodings are skipped.
function uncompress(bytes,expected) {
  if (bytes[0]!==31 || bytes[1]!==157) return bytes;
  if (bytes[2]!==16 || expected>MAX_BLOCK || expected<=0) return null;
  const limit=Math.min(65536,256+expected);
  const out=new Uint8Array(expected),prefixes=new Uint16Array(limit);
  const tails=new Uint8Array(limit),reverse=new Uint8Array(limit);
  let bits=9, start=24, pos=start, next=256, old=-1, first=0, used=0;
  while(pos+bits<=bytes.length*8 && used<out.length) {
    if (next===(1<<bits) && bits<16) {
      const block=bits*8;
      pos=start+Math.ceil((pos-start)/block)*block;
      start=pos;
      bits++;
      if (pos+bits>bytes.length*8) break;
    }
    const i=pos>>3;
    const code=((bytes[i]|(bytes[i+1]<<8)|(bytes[i+2]<<16)) >>> (pos&7)) & ((1<<bits)-1);
    pos+=bits;
    if (code>next || (old===-1 && code>255)) return null;
    let c=code, n=0;
    if(c===next) { reverse[n++]=first; c=old; }
    while(c>255) {
      if(n>=limit-1 || c>=next) return null;
      reverse[n++]=tails[c];
      c=prefixes[c];
    }
    first=c;
    if(used+n+1>out.length) return null;
    out[used++]=c;
    while(n) out[used++]=reverse[--n];
    if(old!==-1 && next<limit) {
      prefixes[next]=old;tails[next]=first;next++;
    }
    old=code;
  }
  return used===expected ? out : null;
}

function jpeg(bytes) {
  if (!bytes || bytes.length<16 || bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255) return null;
  let pixels=0;
  for(let pos=2;pos+8<bytes.length && bytes[pos]===255;) {
    const marker=bytes[pos+1];
    if(marker===218) break;
    const len=bytes[pos+2]*256+bytes[pos+3];
    if(len<2 || pos+len+2>bytes.length) return null;
    if([192,193,194].includes(marker)) {
      pixels=(bytes[pos+5]*256+bytes[pos+6])*(bytes[pos+7]*256+bytes[pos+8]);
      break;
    }
    pos+=2+len;
  }
  if(!pixels || pixels>4194304) return null;
  for(let i=bytes.length-1;i>3;i--)
    if(bytes[i]===217 && bytes[i-1]===255) return new Blob([bytes.subarray(0,i+1)],{type:'image/jpeg'});
  return null;
}

async function readIndex(file,header) {
  const base=header.indexOf('#Creo ');
  const result=new Map();
  if(base<0) return result;
  let toc=header.indexOf('#UGC_TOC ');
  const visited=new Set();
  for(let i=0;i<32 && toc>=0 && toc<file.size && !visited.has(toc);i++) {
    visited.add(toc);
    const data=i===0 && header.length-toc>=3900 ? header.slice(toc) : binary(await region(file,toc,8192));
    if(!data.startsWith('#UGC_TOC ')) break;
    let next=-1;
    const checkSum=data.startsWith('#UGC_TOC 2 ');
    for(const line of data.split('\n').slice(1)) {
      if(line.startsWith('#') || !line.includes('#')) break;
      const row=line.match(/^([^ #\n]+) ([a-f0-9]+) ([a-f0-9]+) ([a-f0-9]+) /i);
      if(!row) continue;
      const [,tag,offset,size,decoded]=row;
      if(!wanted.test(tag))continue;
      const suffix=checkSum && line.trimEnd().match(/ ([a-f\d]{4}) ([a-f\d]{4})#*$/i);
      // A malformed v2 checksum must never downgrade to an unchecked
      // payload. Repeated target entries cannot establish a unique source.
      if(tag!=='NEXT_TOC_ENTRY' && ((checkSum && !suffix) || result.has(tag)))return new Map();
      const check=suffix && suffix.slice(1).map(v=>Number.parseInt(v,16));
      const start=base+Number.parseInt(offset,16);
      const length=Number.parseInt(size,16);
      if(!Number.isSafeInteger(start) || length>MAX_BLOCK || start+length>file.size || length<1) continue;
      if(tag==='NEXT_TOC_ENTRY') next=start;
      else result.set(tag,{start,length,check,decoded:Number.parseInt(decoded,16)});
    }
    toc=next;
  }
  return result;
}

export async function block(file,index,tag,initial=null) {
  const ref=index.get(tag);
  const label='#'+tag+'\n';
  if(!ref || !(ref.decoded>0 && ref.decoded<=MAX_BLOCK)) return null;
  const bytes=initial?.length>=ref.start+ref.length?initial.subarray(ref.start,ref.start+ref.length):await region(file,ref.start,ref.length);
  if(binary(bytes.subarray(0,label.length))!==label) return null;
  const raw=bytes.subarray(label.length);
  if(ref.check) {
    let a=0,b=0;
    for(const byte of raw){a=(a+byte)&65535;b=(b+a)&65535}
    if(ref.check[0]!==a || ref.check[1]!==b)return null;
  }
  const data=uncompress(raw,ref.decoded);
  return data?.length===ref.decoded?data:null;
}



const constants=new Map([[4,1-Number.EPSILON/2],[5,-1+Number.EPSILON/2],[7,.001],[9,.005],[10,.01],[11,.06],
  [12,.1],[13,.25],[14,.5],[15,1],[16,-1],[17,Math.PI],[18,Math.PI/2],
  [19,Math.PI*2],[20,Math.PI*1.5],[21,-Math.PI],[22,-Math.PI/2],[23,-Math.PI*2],[24,0]]);
const dictHigh=new Uint16Array(224);
// A packed double stores a two-byte prefix as the token and six literal bytes.
for(const [lo,hi,start] of [
  [75,76,0x3fb0],[77,77,0x3fb5],[78,83,0x3fc0],[84,87,0x3fc7],[88,89,0x3fcc],
  [90,163,0x3fcf],[164,164,0xbfc0],[165,166,0xbfd0],[167,178,0xbfd3],
  [179,207,0xbfe0],[208,220,0xbffe],[221,221,0xc00c],[222,223,0xc010]
])for(let i=lo;i<=hi;i++)dictHigh[i]=start+i-lo;
const invalid=()=>{throw new Error('保存记录的编码或范围暂不支持。')};
export class PSB {
  constructor(s,pos=0){this.s=s;this.at=pos;this.value=new DataView(new ArrayBuffer(8))}
  peek(){if(this.at>=this.s.length)invalid();return this.s.charCodeAt(this.at)}
  byte(){const x=this.peek();this.at++;return x}
  token(t){if(!this.s.startsWith(t,this.at))invalid();this.at+=t.length}
  int(){
    const a=this.byte();
    if(a<128)return a;
    if(a<192)return (a-128)*256+this.byte();
    if(a<224)return (a-192)*65536+this.byte()*256+this.byte();
    invalid();
  }
  field(){
    const end=this.s.indexOf('\0',this.at);
    if(end<0 || end>this.at+256)invalid();
    const value=textField(this.s.slice(this.at,end));
    this.at=end+1;
    if(/[\\/]/.test(value))invalid();
    return value;
  }
  scalar(){
    const n=this.byte(),d=this.value;
    if(constants.has(n))return constants.get(n);
    d.setFloat64(0,0);
    const bytes=(i,count)=>{for(let j=i;j<i+count;j++)d.setUint8(j,this.byte())};
    if(n<=2){
      const c=this.byte();
      if(!constants.has(c))invalid();
      d.setFloat64(0,constants.get(c));
      bytes(7-n,n+1);
    } else if(n>=25 && n<=74){
      const code=n-(n>=50?50:25),mode=code%5;
      d.setUint8(0,(n>=50?188:60)+Math.floor(code/5));
      bytes(1,[7,2,2,3,6][mode]);
      if(mode===1)for(let i=3;i<8;i++)d.setUint8(i,d.getUint8(2));
    } else if(dictHigh[n]){
      d.setUint16(0,dictHigh[n]);
      bytes(2,6);
    } else if(n>=234&&n<=237)bytes(0,[3,4,7,8][n-234]);
    else if(n===238){
      bytes(0,3);if(d.getUint8(2)!==255)invalid();
      for(let i=3;i<8;i++)d.setUint8(i,255);
    } else invalid();
    const v=d.getFloat64(0);
    if(!Number.isFinite(v))invalid();
    return v;
  }
  array(count){
    const out=[];
    while(out.length<count){
      const a=this.peek();
      if(a>=228 && a<=231){
        this.at++;
        const n=a===231?this.int():a-227;
        if(!out.length || n<1 || n+out.length>count)invalid();
        for(let i=0;i<n;i++)out.push(out.at(-1));
      } else out.push(this.scalar());
    }
    return out;
  }
}

export function rigid(v){
  if(v?.length!==12 || v.some(x=>!Number.isFinite(x) || Math.abs(x)>1e8))return false;
  for(let i=0;i<9;i+=3)for(let j=0;j<=i;j+=3){
    const dot=v[i]*v[j]+v[i+1]*v[j+1]+v[i+2]*v[j+2];
    if(Math.abs(dot-(i===j?1:0))>1e-6)return false;
  }
  return v[0]*(v[4]*v[8]-v[5]*v[7])-v[1]*(v[3]*v[8]-v[5]*v[6])+v[2]*(v[3]*v[7]-v[4]*v[6])>.99999;
}
const memberMarker='\xe0\x00members\0';
function parseMembers(s) {
  const rows=[],start=s.indexOf(memberMarker);
  let expected=null,complete=false,hasRef=false;
  if(start<0 || s.indexOf(memberMarker,start+1)>=0)return {rows,expected,complete};
  const data=s.slice(start+memberMarker.length),p=new PSB(data);
  try{
    if(data.startsWith('\xe1'))return {rows,expected:0,complete:true};
    p.token('\xf1\xf8');expected=p.int();
    if(expected>50000)invalid();
    p.token('\xf7');const element=p.int();p.token('\xfb\xe3');
    for(let i=0;i<expected;i++){
      if(!i)p.token('\xe0\x01id\0');
      const id=p.int();
      if(!i)p.token('\xe0\x01type\0');
      const type=p.byte(),ext=type===1?'.asm':type===2?'.prt':invalid();
      if(!i)p.token('\xe0\x0aname\0');
      const name=p.field();
      if(!i)p.token('\xe0\x0afamily_name\0');
      const family=p.field();
      if(!name || !family)invalid();
      if(!i)hasRef=p.s.startsWith('\xe0\0tha_ref\0',p.at);
      if(hasRef){
        if(!i)p.token('\xe0\0tha_ref\0');
        p.token('\xe1');
      }
      let frame=[];
      if(!i)for(const key of ['e1','e2','e3','origin']){
        p.token('\xe0\x02'+key+'\0\xf8\x03');
        frame.push(...p.array(3));
      }else frame=p.array(12);
      if(p.peek()===241){p.token('\xf1\xf7');if(p.int()!==element)invalid()}
      p.token(i===expected-1?'\xf4':'\xe3');
      rows.push({id,name:name+ext,family:fold(name)===fold(family)?'':family+ext,frame:rigid(frame)?frame:null});
    }
    complete=rows.length===expected;
  }catch{
    // Recover names only, never placements. Keep the valid prefix in order.
    const names=[];
    const re=/([\x01\x02])(?:\xe0\nname\x00)?([^\x00]{1,256})\x00(?:\xe0\nfamily_name\x00)?\2\x00/g;
    for(const match of data.matchAll(re)){
      const name=textField(match[2]);
      if(!name || /[\\/]/.test(name))continue;
      names.push(name+(match[1]==='\x01'?'.asm':'.prt'));
      if(names.length>=Math.min(expected||50000,50000))break;
    }
    if(rows.every((r,i)=>r.name===names[i]))
      for(const name of names.slice(rows.length))rows.push({id:null,name,family:'',frame:null});
  }
  const byId=new Map();
  for(const row of rows){
    if(row.id==null)continue;
    const seen=byId.get(row.id);
    if(!seen){byId.set(row.id,row);continue}
    seen.frame=row.frame=null;
    seen.duplicateId=row.duplicateId=true;
    complete=false;
  }
  return {rows,expected,complete};
}

const LENGTH = new Map(Object.entries({mm:1,cm:10,m:1000,in:25.4,inch:25.4,ft:304.8,foot:304.8,um:.001,micron:.001}));
const MASS = new Map(Object.entries({tonne:1e6,kg:1000,g:1,mg:.001,lbm:453.59237,lb:453.59237,ips_mass_unit:175126.83523446353}));
function getUnits(s){
  const field=key=>s.match(new RegExp('PTC_UNITS_'+key+'\\x00\\xe23(?:\\xf7[\\s\\S])?([a-z]{1,8})\\x00','i'))?.[1]?.toLowerCase();
  const length=field('LENGTH'),mass=field('MASS');
  return {length:LENGTH.has(length)?length:null,mm:LENGTH.get(length)??null,
    mass:MASS.has(mass)?mass:null,grams:MASS.get(mass)??null};
}
function unitRecord(bytes){
  if(!bytes)return null;
  const s=binary(bytes),marker='\xe0\x02double_xar\0\xf8\x0a',i=s.indexOf(marker);
  const names=s.match(/Offset\x00([a-z]{1,8})\x00Expression\x00/i);
  if(i<0 || !names)return null;
  try{
    const p=new PSB(s,i+marker.length);
    const a=p.array(10);
    p.token('\xe0\x03string_xar\0');
    const length=names[1].toLowerCase(),mm=LENGTH.get(length);
    if(!mm || Math.abs(a[0]*1000-mm)>1e-8 || a[1]!==0)return null;
    const mass=s.match(/Unit_Mass\x00mass\x00([a-z_]{1,20})\x00/i)?.[1]?.toLowerCase();
    const grams=MASS.get(mass);
    const ok=grams&&Math.abs(a[4]*1000-grams)<1e-6 && a[5]===0;
    return {length,mm,mass:ok?mass:null,grams:ok?grams:null};
  }catch{return null}
}
// Only display a self-consistent active saved mass record. Missing, zero,
// stale-looking or conflicting records have no numeric fallback.
function massRecord(bytes,units){
  if(!bytes || !units.mm || !units.grams)return null;
  const s=binary(bytes);
  const marker='\xe0\x00mass\0\xf1\xe2\xe0\x01attr\0\x01\xe0\x02value\0';
  const i=s.indexOf(marker);
  if(i<0 || s.indexOf(marker,i+1)>=0)return null;
  try{
    const p=new PSB(s,i+marker.length),mass=p.scalar();
    let ref;
    const prop=(name,first)=>{
      p.token('\xe0\x00'+name+'\0'+(first?'\xf1':'')+'\xe2\xf7');
      if(first)ref=p.int();else if(p.int()!==ref)invalid();
      p.token('\x01');
      return p.scalar();
    };
    const volume=prop('volume',true),density=prop('aver_density'),area=prop('surfarea');
    p.token('\xe0\x00cg\0');
    const grams=mass*units.grams,mm3=volume*units.mm**3,mm2=area*units.mm**2;
    if([grams,mm3,mm2,density].every(v=>v>0&&v<1e16) &&
       Math.abs(density*volume/mass-1)<.0001)return {grams,mm3,mm2};
  }catch{}
  return null;
}
export function readMaterial(data) {
  if(!data)return null;
  const mat=binary(data).match(/PTC_MATERIAL_NAME\0[\s\S]{1,16}?\xe33([^\0]{1,110})\0/);
  const value=mat ? textField(mat[1]) : '';
  return value && !/^(?:N-?A|NONE|PTC_SYSTEM_MTRL_PROPS|UNASSIGNED|NULL|DEFAULT|NOT_SET)$/i.test(value)?value:null;
}

export async function readNative(file) {
  const type=file.name.match(NATIVE)?.[2]?.toLowerCase();
  const initial=await region(file,0,8192),header=binary(initial);
  const kind=header.match(/^#UGC:\d+ +(ASSEMBLY|PART)\b/i)?.[1]?.toUpperCase();
  const verified=!!type && kind===(type==='asm'?'ASSEMBLY':'PART');
  if(!verified)return {verified:false,index:new Map(),rows:[],expected:null,complete:false,units:{}};
  // Older headers identify a major/minor release and an M/F date code.
  const legacy=header.match(/(?:^|\n)#Creo +TM +(\d+\.\d+)\b[^\r\n]{0,110}? +([MF]\d{3})[ \t]*\r?\n/);
  const build=header.match(/(?:^|\n)#Creo[^\r\n]{0,110}?\s(\d+\.\d+\.\d+\.\d+)\s*(?:\r?\n)/)?.[1] ||
    (legacy?legacy[1]+' '+legacy[2]:undefined);
  const index=await readIndex(file,header);
  const [neu,definition]=await Promise.all([
    block(file,index,type==='asm'?'NeuAsmSld':'NeuPrtSld',initial),
    block(file,index,'ND:0:UnitSystemDef_L03:1',initial)
  ]);
  const s=neu?binary(neu):'';
  const members=type==='asm'?parseMembers(s):{rows:[],expected:0,complete:true};
  const stated=getUnits(s);
  const active=unitRecord(definition);
  // PTC_UNITS_* can describe a model imported from another unit system.
  // A verified active definition (label + numeric scale) takes precedence.
  const units=active?{...active,source:'active',
    conflictingLength:stated.length && stated.mm!==active.mm?stated.length:null,
    conflictingMm:stated.mm && stated.mm!==active.mm?stated.mm:null,
    conflictingMass:stated.mass && active.mass && stated.mass!==active.mass?stated.mass:null}:
    {...stated,source:'attribute'};
  return {verified,build,index,units,validation:readValidation(s,type,units),...members};
}
export async function savedProperties(file,info,{light=false}={}){
  if(light)return {material:readMaterial(await block(file,info.index,'LargeText'))};
  const [preview,large,basic]=await Promise.all(['THMB_IMG_MAIN','LargeText','BasicText'].map(tag=>block(file,info.index,tag)));
  return {thumbnail:jpeg(preview),material:readMaterial(large),mass:massRecord(basic,info.units)};
}


// In some exported archives the filesystem escaped a single UTF-16 code
// unit in the basename. Restrict aliasing to a full internal model name,
// never a suffix, approximate text or arbitrary file metadata.
export async function confirmEscapedModel(file,info,expected){
  if(!info.verified)return false;
  const b=await block(file,info.index,'LargeText');
  if(!b)return false;
  const s=binary(b.subarray(0,1024));
  const first=s.match(/^\xe0\0Sld_LargeText\0\xe3\xe0\0names_table\0[\s\S]{1,64}?\xe0\x0aname\0([^\0]{1,256})\0/);
  return !!first && fold(textField(first[1]))===expected;
}


// Independent containment witness for tests and review. A saved envelope
// can include hidden items or construction geometry. Never infer a solid
// volume or an exact stock size from it.
export async function savedEnvelope(file,info){
  if(!info?.units?.mm)return null;
  const raw=await block(file,info.index,'ND:0:Model_L05_PX:1');
  if(!raw)return null;
  const s=binary(raw),i=s.indexOf('\xe0\x02double_xar\0\xf8');
  const key='\x23\x11\x2e\x0b\xe8\x26\xd6\x95';
  const at=s.lastIndexOf(key);
  if(i<0 || at<i)return null;
  const tail=at+key.length;
  for(const skip of [0,1]){
    if(skip && s.charCodeAt(tail)!==16)break;
    try{
      const p=new PSB(s,tail+skip);
      const bounds=p.array(6).map(v=>v*info.units.mm);
      p.token('\xe0\x03string_xar\0');
      const sizes=bounds.slice(3).map((max,i)=>max-bounds[i]);
      if(bounds.every(v=>Number.isFinite(v)&&Math.abs(v)<1e8) && sizes.every(v=>v>=0) &&
         sizes.some(v=>v>0))return bounds;
    }catch{}
  }
  return null;
}


// Creo validation attributes describe an earlier import or regeneration.
// Keep these distinct from continuously recalculated physical properties.
function readValidation(s,type,units){
  const values={},refType=type==='asm'?1:2;
  function property(name,number=true){
    const marker=name+'\0',at=s.indexOf(marker);
    if(at<0 || s.indexOf(marker,at+marker.length)>=0 || at>0 && ![0,227].includes(s.charCodeAt(at-1)))return null;
    const p=new PSB(s,at+marker.length);
    const maybe=t=>{if(!p.s.startsWith(t,p.at))return false;p.at+=t.length;return true};
    try{
      const labeled=maybe('\xe0\0value\0');
      p.token('\xe2');if(labeled)p.token('\xe0\x01type\0');
      p.token(number?'2':'3');
      if(!maybe(number?'\xe0\x02value(d_val)\0':'\xe0\x0avalue(s_val)\0') && maybe('\xf7'))p.int();
      const v=number?p.scalar():p.field();
      if(maybe('\xf1')){p.token('\xf7');p.int()}
      if(labeled){p.token('\xe0\x01ref_id\0');maybe('\xf1')}
      p.token('\xf6');if(labeled)p.token('\xe0\x01ref_type\0');
      if(p.int()!==refType)return null;
      if(labeled)p.token('\xe0\x0aref_name\0');
      p.token('\xe1');
      if(labeled)p.token('\xe0\x0aunit\0');
      p.token('\xe1');
      if(labeled)p.token('\xe0\x01designated\0');
      if(p.byte()>1)return null;
      return v;
    }catch{return null}
  }
  const score=property('PTC_VAL_IMP_SCORE',false);
  if(score && /^[A-Z_ ]{1,24}$/.test(score))values.score=score;
  for(const [field,source,power] of [
    ['mm3','PTC_MP_VAL_IMP_VOLUME',3],['mm2','PTC_MP_VAL_IMP_AREA',2],
    ['originalVolume','PTC_MP_IMP_VOLUME',3],['originalArea','PTC_MP_IMP_AREA',2]
  ]){
    const v=property(source);
    if(!(v>0) || !units.mm)continue;
    const scaled=v*units.mm**power;
    if(scaled>=1e-12 && scaled<1e18)values[field]=scaled;
  }
  if(!values.mm3 && !values.mm2 && !values.originalArea && !values.originalVolume)return null;
  values.caution=units.source!=='active' || !!units.conflictingLength ||
    (values.score && values.score!=='PASS') ||
    (!!values.mm3 && !!values.mm2 && values.mm2**3<36*Math.PI*values.mm3**2*.997);
  return values;
}

