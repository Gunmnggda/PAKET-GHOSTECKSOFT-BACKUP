(()=>{
const get=k=>{try{return localStorage.getItem(k)}catch{return null}};
const set=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
const list=()=>{try{return JSON.parse(get("ghosteck_slots"))||[]}catch{return[]}};
const put=a=>set("ghosteck_slots",JSON.stringify(a.slice(-2)));
const save=s=>{const a=list(),i=a.findIndex(x=>x.sessionId===s.sessionId);i<0?a.push(s):a[i]={...a[i],...s};put(a)};
const activate=s=>{set("ghosteck_session_name",s.name);set("ghosteck_session_id",s.sessionId);set("ghosteck_session_token",s.sessionToken);location.reload()};
window.gsSlots={save,use:activate,
 items:d=>{if(d&&!list().some(x=>x.sessionId===d.sessionId))save(d);return list()},
 drop:()=>put(list().filter(x=>x.sessionId!==get("ghosteck_session_id"))),
 add:()=>{["name","id","token"].forEach(k=>localStorage.removeItem("ghosteck_session_"+k));location.reload()},
 device:()=>{let d=get("ghosteck_device");if(!d){d=Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,12);set("ghosteck_device",d)}return d}};
const songs=[["Blankspace","/assets/aistudio/blankspace_e7249685.mp3"],["About You - The 1975","/assets/aistudio/lagu_baru.mp3"]];
const any=()=>Math.floor(Math.random()*songs.length);
const saved=get("ghosteck_song");
let choice=songs[saved]?saved:"acak",playing=choice==="acak"?any():+choice;
window.gsRole="member";
window.gsMusic={choice:()=>choice,src:()=>songs[playing][1],
 options:()=>[["acak","Acak"],...songs.map((s,i)=>[String(i),s[0]])],
 set:v=>{choice=v;set("ghosteck_song",v);playing=v==="acak"?any():+v;const a=document.querySelector("audio");if(!a)return;a.src=songs[playing][1];a.muted||a.play().catch(()=>{})}};
const json=Response.prototype.json;
Response.prototype.json=function(){return json.call(this).catch(()=>{throw new Error("Server sedang tidak merespons. Coba lagi.")})};
let y=null,pull=0,tip;
addEventListener("touchstart",e=>{y=scrollY<=0&&e.touches.length===1&&!e.target.closest(".overflow-y-auto,input,textarea,[role=dialog]")?e.touches[0].clientY:null;pull=0},{passive:true});
addEventListener("touchmove",e=>{if(y===null)return;pull=e.touches[0].clientY-y;
 if(!tip){tip=document.createElement("div");tip.className="gs-pull";document.body.appendChild(tip)}
 tip.style.display=pull>20&&scrollY<=0?"block":"none";tip.textContent=pull>110?"Lepas untuk memuat ulang":"Tarik untuk memuat ulang"},{passive:true});
const end=ok=>{if(tip)tip.style.display="none";if(ok&&y!==null&&pull>110&&scrollY<=0)location.reload();y=null};
addEventListener("touchend",()=>end(true));addEventListener("touchcancel",()=>end(false));
})();
