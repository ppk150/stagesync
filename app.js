import {SERVICE,COMMAND,STATE,OP,sleep,encode,decode,err,clamp,volume,suggest} from './protocol.js';
const $=id=>document.getElementById(id);let devices=[],demo=false,busy=false,session=null,abort=null,epoch=0;const names=['Guitar 1','Guitar 2','Bass'];
const note=(s,error=false)=>{$('notice').textContent=s;$('notice').classList.toggle('error',error)};
const active=()=>devices.filter(d=>d.connected&&d.s.auth&&d.s.armed);
const selected=()=>active().filter(d=>d.checked);
const fmt=v=>(v/10).toFixed(1);const db=v=>v.toFixed(1)+' dBFS';
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function btn(text,fn,disabled=false,cls=''){const e=el('button',text,cls);e.disabled=disabled;e.onclick=fn;return e;}
function inp(type,value,attrs={}){const e=el('input');e.type=type;e.value=value;Object.assign(e,attrs);return e;}
function confirmAction(text,fn){if(window.confirm(text))return run(fn);}
let live=null,stopping=false;
async function run(fn){if(busy||live||stopping)return;busy=true;render();try{await fn()}catch(e){note(e.message||String(e),true)}finally{busy=false;render()}}
function canControl(d){return d.connected&&d.s.auth&&d.s.armed&&!busy&&!session;}
async function read(d){d.s=decode(await d.state.readValue());return d.s;}
async function wire(d,op,val){if(!d.connected)throw Error(d.name+' 연결 끊김');if(d.demo){await sleep(40);demoCommand(d,op,val);return d.s;}await read(d);if(stopping&&op===OP.VOL)return;const seq=(d.s.seq+1)&65535;await d.cmd.writeValueWithResponse(encode(seq,op,val));const deadline=Date.now()+4000;do{await sleep(op===OP.VOL?25:100);if(stopping&&op===OP.VOL)return;await read(d);if(d.s.seq===seq){if(d.s.result)throw Error(d.name+': '+(err[d.s.result]||'오류'));return d.s;}}while(Date.now()<deadline&&d.connected);throw Error(d.name+' 명령 응답 시간 초과. 재시도 전 상태 확인/STOP 필요');}
function send(d,op,val=0){const p=(d.queue||Promise.resolve()).catch(()=>{}).then(()=>wire(d,op,val));d.queue=p;return p;}
async function settle(d){const limit=Date.now()+6000;while(d.s.moving&&Date.now()<limit){await sleep(120);if(!d.demo)await read(d);}if(d.s.moving)throw Error('모터 명령 이동 시간 초과');}
async function setVol(d,v){if(v>d.s.cap)throw Error(d.name+' 최대 볼륨 '+fmt(d.s.cap));await send(d,OP.VOL,v);}
async function add(){if(!navigator.bluetooth)throw Error('Android Chrome/HTTPS에서 열어 주세요.');const device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE]}]});if(devices.some(d=>d.id===device.id))throw Error('이미 등록된 장치');const d={id:device.id,name:device.name||'StageSync',device,checked:true,connected:false,s:{},queue:Promise.resolve()};devices.push(d);device.addEventListener('gattserverdisconnected',()=>{d.connected=false;d.s.armed=false;cancelSound('BLE 연결 끊김');note(d.name+' 연결 끊김. 재연결 후 영점 확인 필요',true);render()});try{await attach(d);note(d.name+' 연결됨. PIN 인증 및 영점 확인 필요.')}catch(e){devices=devices.filter(x=>x!==d);device.gatt.disconnect();throw e;}}
async function attach(d){const server=await d.device.gatt.connect();const svc=await server.getPrimaryService(SERVICE);d.cmd=await svc.getCharacteristic(COMMAND);d.state=await svc.getCharacteristic(STATE);d.connected=true;try{await read(d)}catch(e){d.connected=false;d.device.gatt.disconnect();throw e;}}
function demoCommand(d,op,v){let s=d.s;s.seq++;s.result=0;const bad=()=>{throw Error('데모: 현재 상태에서 실행 불가')};if(op===OP.STOP){Object.assign(s,{armed:false,prep:false,pwm:false,calMode:false,minSet:false});return;}if(op===OP.AUTH){s.auth=v===1234;if(!s.auth)bad();return;}if(!s.auth)bad();switch(op){case OP.CENTER:Object.assign(s,{armed:true,pwm:true,vol:50,us:1500,target:1500});break;case OP.VOL:if(!s.armed||v>s.cap)bad();s.vol=v;s.us=s.target=Math.round(s.min+(s.max-s.min)*v/100);break;default:bad();}}
function initDemo(){if(devices.some(d=>!d.demo))throw Error('실제 장치를 모두 제거한 후 데모를 실행하세요.');demo=true;devices=names.map((name,i)=>({name,id:'demo'+i,checked:true,connected:true,demo:true,s:{seq:0,auth:true,cal:true,armed:true,prep:false,calMode:false,minSet:false,pwm:true,moving:false,vol:50,cap:100,min:500,max:2500,us:1500,target:1500}}));note('데모 모드: BLE와 음량은 시뮬레이션입니다. 실제 모터·마이크 미사용.');}
function render(){live=null;const root=$('devices');const opened=new Set([...root.querySelectorAll('details[open]')].map(x=>x.dataset.id));root.replaceChildren();$('mode').textContent=demo?'DEMO · 가상':'실제 BLE';$('count').textContent=devices.filter(d=>d.connected).length+' / 3';$('connect').disabled=busy||!!session||demo||devices.length>=3;$('demo').disabled=busy||!!session||devices.some(d=>!d.demo);$('stop').disabled=devices.length===0;
for(const d of devices){const s=d.s;const card=el('article',undefined,'device'),head=el('div',undefined,'devicehead'),check=inp('checkbox','',{checked:d.checked,disabled:busy||!!session});check.setAttribute('aria-label','그룹 선택 '+d.name);check.onchange=()=>{d.checked=check.checked};head.append(check);const name=el('div',undefined,'flex');const title=el('strong',d.name);name.append(title,el('div',d.connected?(s.armed&&s.auth?'● 활성 · 명령 위치':s.auth?'● 정지':'● PIN 인증 필요'):'○ 연결 끊김','muted'));head.append(name);head.append(btn('제거',()=>run(async()=>{if(d.connected){try{await send(d,OP.STOP)}finally{if(!d.demo)d.device.gatt.disconnect();}}devices=devices.filter(x=>x!==d);if(!devices.length)demo=false;}),busy||!!session));card.append(head);
if(!d.connected){card.append(btn('재연결',()=>run(()=>attach(d)),busy||!!session));root.append(card);continue;}
if(!s.auth){const pin=inp('password','1234',{inputMode:'numeric',maxLength:4});pin.setAttribute('aria-label','접근 PIN');const row=el('div',undefined,'row');row.append(pin,btn('PIN 인증',()=>run(async()=>{if(!/^\d{4}$/.test(pin.value))throw Error('PIN 4자리');await send(d,OP.AUTH,Number(pin.value));note('인증 완료')}),busy||!!session));card.append(row);}

const off=!canControl(d), cap=s.cap??100;
card.style.setProperty('--accent',['#6ce3ca','#94c7ff','#ffc37a'][devices.indexOf(d)]);
const v=el('div',undefined,'strip'), rail=el('div',undefined,'rail');
const slider=inp('range',0,{min:0,max:cap,step:1,disabled:off});
slider.value=s.vol;
slider.className='slider';
slider.dataset.id=d.id;
slider.setAttribute('aria-label',d.name+' 볼륨');
const num=inp('number',fmt(s.vol),{min:0,max:cap/10,step:0.1,disabled:off,inputMode:'decimal'});
num.setAttribute('aria-label',d.name+' 숫자 볼륨');
const edit=el('label',undefined,'edit'), label=el('div','','readout');
edit.append(num,'직접 입력');
num.onfocus=()=>num.select();
num.onchange=()=>run(()=>setVol(d,volume(num.value)));
function display(n,preview=false){
  card.classList.toggle('preview',preview);
  card.style.setProperty('--fill',(cap?n/cap*100:0)+'%');
  slider.setAttribute('aria-valuetext',fmt(n));
  num.value=fmt(n);
  label.textContent=(preview?'실시간 목표 ':'목표 ')+n*3+'° · '+(500+n*20)+' µs'+(s.pwm?'':' · PWM 정지');
}
display(s.vol);
// Only the newest target survives while the previous BLE command is in flight.
const drag={slider,pending:null,sending:false,done:false};
async function flush(){
  if(live!==drag||drag.sending)return;
  drag.sending=true;
  try{
    while(live===drag && drag.pending!==null){
      const target=drag.pending;
      drag.pending=null;
      if(target!==d.s.vol)await setVol(d,target);
    }
  }catch(e){
    if(live===drag){note(e.message,true);render()}
  }finally{
    drag.sending=false;
    if(live===drag&&drag.done)render();
  }
}
slider.onpointerdown=e=>{
  if(stopping||!canControl(d)||live&&(live!==drag||drag.done)){e.preventDefault();return}
  live=drag;
  drag.done=false;
  slider.setPointerCapture(e.pointerId);
};
slider.oninput=()=>{
  if(stopping||!slider.isConnected||!canControl(d)||live&&live!==drag)return;
  live=drag;
  drag.pending=Number(slider.value);
  display(drag.pending,true);
  flush();
};
function finish(cancel=false){
  if(live!==drag||drag.done)return;
  drag.pending=cancel?null:Number(slider.value);
  drag.done=true;
  flush();
}
slider.onchange=()=>finish();
slider.onlostpointercapture=()=>finish();
slider.onpointercancel=()=>finish(true);
slider.onkeydown=e=>{
  const delta={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1}[e.key];
  if(!delta)return;
  e.preventDefault();
  const n=s.vol+delta;
  if(e.repeat||n<0||n>cap)return;
  run(()=>setVol(d,n)).then(()=>[...$('devices').querySelectorAll('.slider')].find(x=>x.dataset.id===d.id)?.focus({preventScroll:true}));
};
rail.append(slider);
const steps=el('div',undefined,'steps');
for(const n of [-1,1])steps.append(btn(n>0?'＋':'−',()=>run(()=>setVol(d,s.vol+n)),off||s.vol+n<0||s.vol+n>cap));
v.append(edit,rail,steps);

const row=el('div',undefined,'row');
for(const n of [0,50,100])row.append(btn(n===50?'중앙 150°':n*3+'°',()=>run(()=>setVol(d,n)),off));
if(!s.armed&&s.auth)row.append(btn('중앙에서 재시작',()=>confirmAction('벨트를 분리했나요? 서보가 150°로 이동합니다.',()=>send(d,OP.CENTER)),busy||!!session));
card.append(v,label,row);root.append(card);}
if(!devices.length)root.append(el('p','연결된 앰프가 없습니다. BLE 장치 연결 또는 데모 3대를 선택하세요.','muted'));
for(const b of document.querySelectorAll('[data-group],#groupSet'))b.disabled=busy||!!session||!selected().length; $('mute').disabled=busy||!active().length;
renderSound();}
async function group(val,relative=false,all=false){const ds=all?active():selected();const results=await Promise.allSettled(ds.map(async d=>{if(relative)return setVol(d,clamp(d.s.vol+val,0,d.s.cap));if(val>d.s.cap)throw Error(d.name+' 상한 초과, 건너뜀');return setVol(d,val)}));const bad=results.filter(x=>x.status==='rejected');note(`${ds.length-bad.length}/${ds.length}대 명령 수락`+(bad.length?' · '+bad.map(x=>x.reason.message).join(' / '):''),!!bad.length);}
function cancelSound(msg='사운드체크 취소'){epoch++;abort?.abort();abort=null;session=null;$('soundStep').textContent=msg;$('meterBar').style.width='0';}
async function emergency(){if(stopping)return;stopping=true;live=null;cancelSound('STOP: 자동 조정 중단');const ds=devices.filter(d=>d.connected);const res=await Promise.allSettled(ds.map(d=>send(d,OP.STOP)));stopping=false;note('STOP '+res.filter(r=>r.status==='fulfilled').length+'/'+ds.length+'대 응답. 실제 음소거 아님. 재활성화 필요.',res.some(r=>r.status==='rejected'));render();}
$('connect').onclick=()=>run(add);$('demo').onclick=()=>run(initDemo);$('stop').onclick=emergency;document.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>run(()=>group(Number(b.dataset.group),true)));$('groupSet').onclick=()=>run(()=>group(volume($('groupValue').value)));$('mute').onclick=()=>{cancelSound();run(()=>group(0,false,true))};
function renderSound(){const a=active(),ref=$('reference'),old=ref.value,oldBoxes=new Map([...$('targets').querySelectorAll('input')].map(e=>[e.value,e.checked]));ref.replaceChildren();for(const d of a){const o=el('option',d.name);o.value=d.id;ref.append(o)}if(a.some(d=>d.id===old))ref.value=old;ref.disabled=busy||!!session;const targets=$('targets');targets.replaceChildren();for(const d of a.filter(d=>d.id!==ref.value)){const l=el('label',undefined,'inline'),c=inp('checkbox',d.id,{checked:oldBoxes.get(d.id)??true,disabled:busy||!!session});l.append(c,document.createTextNode(d.name));targets.append(l)}$('soundStart').disabled=busy||!!session||a.length<2;$('soundCancel').disabled=!session;$('measure').disabled=busy||!session||session.done||session.pending!==null;$('adjust').disabled=busy||!session||session.pending===null;$('next').disabled=busy||!session||!session.refRead||session.index<0||session.last===null;}
$('reference').onchange=renderSound;
function current(){return session.index<0?session.ref:session.targets[session.index]}
function instruction(){const d=current();$('soundStep').textContent=(session.index<0?'기준 측정':'비교 '+(session.index+1)+' / '+session.targets.length)+' · '+d.name+'만 연주하세요. 다른 앰프는 연주를 멈추고, 스마트폰 위치를 유지한 뒤 측정.';}
$('soundStart').onclick=()=>{try{const a=active(),ref=a.find(d=>d.id===$('reference').value),targets=[...$('targets').querySelectorAll('input:checked')].map(c=>a.find(d=>d.id===c.value)).filter(Boolean);if(!ref||!targets.length)throw Error('기준 및 비교 대상 선택 필요');session={ref,targets,index:-1,refRead:null,pending:null,last:null,steps:0,done:false};epoch++;$('results').replaceChildren();instruction();render()}catch(e){note(e.message,true)}};
$('soundCancel').onclick=()=>{cancelSound();render()};
async function microphone(signal){let stream,ctx;try{if(!navigator.mediaDevices?.getUserMedia)throw Error('마이크는 HTTPS 또는 localhost에서만 사용 가능합니다.');ctx=new (window.AudioContext||window.webkitAudioContext)();await ctx.resume();stream=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false,channelCount:1},video:false});if(signal.aborted)throw Error('측정 취소');const settings=stream.getAudioTracks()[0].getSettings();const warning=['autoGainControl','noiseSuppression','echoCancellation'].filter(k=>settings[k]!==false);const source=ctx.createMediaStreamSource(stream),an=ctx.createAnalyser();an.fftSize=2048;source.connect(an);const data=new Float32Array(an.fftSize);let power=0,clips=0,total=0,frames=0,quiet=0;const end=performance.now()+5000;while(performance.now()<end){if(signal.aborted)throw Error('측정 취소');an.getFloatTimeDomainData(data);let p=0;for(const x of data){p+=x*x;if(Math.abs(x)>=.98)clips++;}p/=data.length;power+=p;total+=data.length;frames++;if(p<1e-5)quiet++;$('meterBar').style.width=clamp((10*Math.log10(Math.max(p,1e-12))+60)*100/60,0,100)+'%';await sleep(90);}const level=10*Math.log10(Math.max(power/frames,1e-12));if(clips/total>.001||level>-3)throw Error('마이크 클리핑/너무 큰 신호: 측정 무효');if(level<-50||quiet>frames*.5)throw Error('신호 부족 또는 무음 구간 과다: 일정하게 연주하고 재측정');return {level,warning};}finally{stream?.getTracks().forEach(t=>t.stop());if(ctx)await ctx.close().catch(()=>{});$('meterBar').style.width='0';}}
function appendResult(text){$('results').append(el('div',text,'result'));}
$('measure').onclick=()=>run(async()=>{const s=session;if(!s)return;const token=epoch,d=current();if(!d.connected||!d.s.armed)throw Error('장치 연결 및 활성 상태 확인');await settle(d);if(token!==epoch||session!==s)return;abort=new AbortController();$('soundStep').textContent=d.name+' 측정 중…';let result;try{if(d.demo){await sleep(900);result={level:-38+0.50*d.s.vol+([0,-6,3][Number(d.id.slice(-1))]||0),warning:[]};}else result=await microphone(abort.signal);}catch(e){if(token===epoch)instruction();throw e}finally{abort=null;}if(token!==epoch||session!==s)return;if(result.warning.length)note('마이크 자동처리 OFF 미확인: '+result.warning.join(', ')+' · 비교 결과 신뢰도 제한',true);const level=result.level;appendResult(d.name+' · 볼륨 '+fmt(d.s.vol)+' · '+db(level));s.last=level;if(s.index<0){s.refRead=level;s.index=0;s.last=null;instruction();return;}const v=suggest(s.refRead,level,d.s.vol,d.s.cap);if(v.done){$('soundStep').textContent=d.name+' 기준 대비 '+v.diff.toFixed(1)+' dB 차이 · ±1dB 이내. 다음 앰프를 선택하세요.';return;}if(s.steps>=8||v.next===d.s.vol){$('soundStep').textContent='상한/하한 또는 8회 조정 제한에 도달. 현재 결과를 확인하고 다음 앰프로 이동하세요.';return;}s.pending=v.next;$('soundStep').textContent=d.name+' · 목표 '+db(s.refRead)+' / 현재 '+db(level)+'\n추천 볼륨 '+fmt(v.next)+' (현재 '+fmt(d.s.vol)+'). 적용 후 재측정하세요.';});
$('adjust').onclick=()=>run(async()=>{const s=session;if(!s||s.pending===null)return;const token=epoch,d=current(),v=s.pending;if(!window.confirm(d.name+' 볼륨 '+fmt(v)+' 적용? 다른 앰프는 연주하지 마세요.'))return;if(token!==epoch)return;await setVol(d,v);await settle(d);if(token!==epoch||session!==s)return;s.pending=null;s.steps++;s.last=null;appendResult(d.name+' → 볼륨 '+fmt(v)+' 명령 수락');instruction();});
$('next').onclick=()=>{const s=session;if(!s)return;s.index++;s.pending=null;s.last=null;s.steps=0;if(s.index>=s.targets.length){cancelSound('사운드체크 종료 · 측정 결과를 확인하세요.');note('순차 사운드체크 완료 (일부 항목은 사용자가 건너뛰었을 수 있음).');}else instruction();render()};
$('support').textContent=window.isSecureContext?(navigator.bluetooth?'BLE 지원 브라우저 · 마이크 권한 필요':'이 브라우저는 Web Bluetooth를 제공하지 않음 · 데모 가능'):'HTTPS 필요 · 실제 BLE/마이크 연결 불가';
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('offline cache',e));
// Only poll idle connections; no concurrent GATT reads during commands.
setInterval(()=>{if(live||stopping||busy||session||document.querySelector(".slider:active,.edit:focus-within,.device.preview"))return;const ds=devices.filter(d=>d.connected&&!d.demo&&d.s.moving);if(!ds.length)return;for(const d of ds){if(d.polling)continue;d.polling=true;d.queue=(d.queue||Promise.resolve()).catch(()=>{}).then(()=>read(d)).catch(()=>{}).finally(()=>{d.polling=false});}},700);
render();
