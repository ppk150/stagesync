export const SERVICE='5e7a1000-9b28-4f2e-9e31-3418da006001',COMMAND='5e7a1001-9b28-4f2e-9e31-3418da006001',STATE='5e7a1002-9b28-4f2e-9e31-3418da006001';
export const OP={AUTH:1,BEGIN_CAL:2,JOG:3,SAVE_MIN:4,SAVE_MAX:5,PREP_ZERO:6,ARM:7,VOL:8,STOP:9,CAP:10,BENCH:11,CENTER:12};
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function encode(seq,op,value=0){const b=new Uint8Array(6);const d=new DataView(b.buffer);b[0]=1;d.setUint16(1,seq,true);b[3]=op;d.setUint16(4,value,true);return b;}
export function decode(d){if(d.byteLength!==16||d.getUint8(0)!==1)throw Error('펌웨어 프로토콜 버전 불일치');const f=d.getUint8(4);return {seq:d.getUint16(1,true),result:d.getUint8(3),auth:!!(f&1),cal:!!(f&2),calMode:!!(f&4),minSet:!!(f&8),prep:!!(f&16),armed:!!(f&32),moving:!!(f&64),pwm:!!(f&128),vol:d.getUint8(5),cap:d.getUint8(6),us:d.getUint16(7,true),min:d.getUint16(9,true),max:d.getUint16(11,true),target:d.getUint16(13,true)};}
export const err=['OK','인증 필요/PIN 오류','현재 상태에서 실행 불가','범위 초과','NVS 저장 오류','PWM 초기화 오류'];
export function clamp(v,a,b){return Math.min(b,Math.max(a,v));}
export function volume(s){const n=Number(s);if(String(s).trim()===''||!Number.isFinite(n)||n<0||n>10)throw Error('볼륨은 0~10 사이');return Math.round(n*10);}
export function suggest(ref,measured,current,cap){const diff=ref-measured;if(Math.abs(diff)<=1)return {next:current,done:true,diff};const step=clamp(Math.round(Math.abs(diff)/2),1,3);return {next:clamp(current+Math.sign(diff)*step,0,cap),done:false,diff};}
