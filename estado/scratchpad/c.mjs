const hex=h=>{h=h.replace('#','');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16))};
const L=c=>{const s=c.map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4});return .2126*s[0]+.7152*s[1]+.0722*s[2]};
const cr=(a,b)=>{const l1=L(hex(a)),l2=L(hex(b));return ((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05))};
const T={bg:'#f7f3ed',surface:'#ffffff',raised:'#fffdfa',text:'#1c1917',muted:'#6b6259',faint:'#746a60',brand:'#c63817',bstrong:'#a93017',bsoft:'#fbe9e2',bcontrast:'#ffffff',success:'#1c6144',ssoft:'#dcefe3',warning:'#8a5a00',danger:'#a3231f',field:'#efe8dd',chip:'#ece3d6',sfill:'#1c6144',sonfill:'#ffffff'};
const D={bg:'#17161a',surface:'#201f24',raised:'#29272e',text:'#f5f1ea',muted:'#b0a79c',faint:'#a49a8e',brand:'#ff6b4a',bstrong:'#ff8a6d',bsoft:'#3b2724',bcontrast:'#171719',success:'#7fd6ae',ssoft:'#24382e',warning:'#f0c26b',danger:'#ff9d94',field:'#2b2830',chip:'#2f2b34',sfill:'#1f5c41',sonfill:'#d9f0e2'};
const fg=['text','muted','faint','brand','bstrong','success','warning','danger'];
const bgk=['bg','surface','raised','field','chip','bsoft','ssoft'];
for(const [name,P] of [['CLARO',T],['ESCURO',D]]){
 console.log('==== '+name);
 let head='          '+bgk.map(b=>b.padStart(8)).join('');console.log(head);
 for(const f of fg){let row=f.padEnd(10);for(const b of bgk){const r=cr(P[f],P[b]);row+=(r.toFixed(2)+(r<4.5?'!':' ')).padStart(8)}console.log(row)}
 console.log('  brand-contrast/brand: '+cr(P.bcontrast,P.brand).toFixed(2));
 console.log('  s-onfill/s-fill: '+cr(P.sonfill,P.sfill).toFixed(2));
}
