// "Point" in the page preview (decision 615): tap an element of the page, say what about it, and it goes with your
// next message – where it is, what it says and a small picture. POINT_SCRIPT runs inside the previewed page (a sandboxed
// frame that can reach nothing of the app); app/point-ui.js is the app's side. What the page sends back is only words
// and a picture for a chip you see, and only while you are pointing.

/** The page's side. It does nothing until the app says { ocmPoint: 'on' }; 'up' takes the element around the picked one. */
export const POINT_SCRIPT = `<script>(function(){
var on=false,cur=null,box=null,turn=0;
function esc(s){return window.CSS&&CSS.escape?CSS.escape(s):s;}
function one(q){try{return document.querySelectorAll(q).length===1;}catch(e){return false;}}
function selector(n){
var parts=[];
while(n&&n.nodeType===1&&n!==document.documentElement){
if(n.id&&one('#'+esc(n.id))){parts.unshift('#'+esc(n.id));break;}
var p=n.localName;
if(p==='body'){parts.unshift(p);break;}
var c=[].slice.call(n.classList||[],0,2).map(function(x){return '.'+esc(x);}).join('');
var same=n.parentElement?[].filter.call(n.parentElement.children,function(x){return x.localName===n.localName;}):[n];
var like=same.filter(function(x){return !c||x.matches(p+c);});
parts.unshift(like.length>1?p+c+':nth-of-type('+(same.indexOf(n)+1)+')':p+c);
if(one(parts.join(' > ')))break;
n=n.parentElement;}
return parts.join(' > ')||'body';}
function words(n){
var secret=n.localName==='input'&&n.type==='password';
return String(n.innerText||n.getAttribute('aria-label')||n.getAttribute('alt')||(!secret&&n.value)||n.getAttribute('placeholder')||n.getAttribute('title')||'').replace(/\\s+/g,' ').trim().slice(0,300);}
function mark(n){
if(!box){box=document.createElement('div');box.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2563eb;background:rgba(37,99,235,.14);border-radius:4px;box-sizing:border-box;margin:0;padding:0';}
if(!n){box.remove();return;}
if(!box.isConnected)document.documentElement.appendChild(box);
var r=n.getBoundingClientRect();
box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';}
function picture(n,done){
var over=false,end=function(v){if(!over){over=true;done(v);}};
setTimeout(function(){end('');},2500);
try{
var r=n.getBoundingClientRect(),all=[n].concat([].slice.call(n.querySelectorAll('*')));
if(!r.width||!r.height||all.length>250)return end('');
var copy=n.cloneNode(true),to=[copy].concat([].slice.call(copy.querySelectorAll('*'))),drop=[];
all.forEach(function(a,i){
var b=to[i],s=getComputedStyle(a),t='';
if(/^(script|iframe|object|embed|video|audio|link)$/.test(a.localName))return drop.push(b);
for(var k=0;k<s.length;k++)t+=s[k]+':'+s.getPropertyValue(s[k])+';';
b.setAttribute('style',t);
[].slice.call(b.attributes).forEach(function(x){if(/^on/i.test(x.name))b.removeAttribute(x.name);});
if(a.localName==='input'&&a.type!=='password')b.setAttribute('value',a.value);
if(a.localName==='textarea')b.textContent=a.value;
if(a.localName==='canvas'){var im=document.createElement('img');im.setAttribute('style',t);try{im.src=a.toDataURL();}catch(e){}b===copy?copy=im:b.replaceWith(im);}});
drop.forEach(function(x){x.remove();});
var bg='#fff';
for(var p=n;p;p=p.parentElement){var c=getComputedStyle(p).backgroundColor;if(c&&c!=='transparent'&&!/, 0\\)$/.test(c)){bg=c;break;}}
var w=Math.ceil(r.width),h=Math.ceil(Math.min(r.height,1600));
copy.style.margin='0';copy.style.position='static';copy.style.transform='none';copy.style.width=r.width+'px';copy.style.height=r.height+'px';copy.style.boxSizing='border-box';
var hold=document.createElement('div');hold.appendChild(copy);
var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><foreignObject width="100%" height="100%">'+new XMLSerializer().serializeToString(hold)+'</foreignObject></svg>';
var pic=new Image();
pic.onerror=function(){end('');};
pic.onload=function(){try{
var z=Math.min(2,800/w,800/h),cv=document.createElement('canvas');cv.width=Math.max(1,Math.round(w*z));cv.height=Math.max(1,Math.round(h*z));
var g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,cv.width,cv.height);g.fillStyle=bg;g.fillRect(0,0,cv.width,cv.height);g.drawImage(pic,0,0,cv.width,cv.height);
end(cv.toDataURL('image/jpeg',0.85));}catch(e){end('');}};
pic.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}catch(e){end('');}}
function pick(n){
if(!n||n.nodeType!==1||n===document.documentElement)n=document.body;
cur=n;mark(n);
var r=n.getBoundingClientRect(),t=n.cloneNode(false),id=++turn;
if(t.localName==='input'&&t.type==='password')t.removeAttribute('value');
var said={ocmPointed:{id:id,selector:selector(n),tag:String(t.outerHTML||'').replace(/<\\/[^>]*>$/,'').replace(/\\s+/g,' ').slice(0,300),text:words(n),w:Math.round(r.width),h:Math.round(r.height)}};
parent.postMessage(said,'*');
picture(n,function(src){if(src&&id===turn)parent.postMessage({ocmPointPic:{id:id,src:src}},'*');});}
['click','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','dblclick','contextmenu'].forEach(function(k){
addEventListener(k,function(e){if(!on)return;e.stopImmediatePropagation();if(k==='click'||k==='contextmenu')e.preventDefault();if(k==='click')pick(e.target);},{capture:true,passive:!/^(click|contextmenu)$/.test(k)});});
['scroll','resize'].forEach(function(k){addEventListener(k,function(){if(on&&cur)mark(cur);},true);});
addEventListener('message',function(e){
if(e.source!==parent||!e.data||!e.data.ocmPoint)return;
var w=e.data.ocmPoint;
if(w==='up'){if(on&&cur&&cur!==document.body)pick(cur.parentElement);return;}
if(w==='clear'||w==='off'){cur=null;turn++;mark(null);}
if(w!=='clear')on=w==='on';});
})();<\/script>`;

const line = (v, max) => String(v ?? '').replace(/[\0-\x1f\x7f`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const size = (v) => Math.max(0, Math.min(99999, Math.round(Number(v) || 0)));

/** What the page said it was tapped on, cut to what a chip needs – or null. */
export function readPointed(d) {
  const p = d?.ocmPointed;
  if (!p || typeof p !== 'object' || typeof p.selector !== 'string') return null;
  const selector = line(p.selector, 300);
  return selector ? { id: Number(p.id) || 0, selector, tag: line(p.tag, 300), text: line(p.text, 300), w: size(p.w), h: size(p.h) } : null;
}

/** The small picture that follows → { id, src }, or null for anything that is not a picture of a sane size. */
export function readPointPic(d) {
  const p = d?.ocmPointPic;
  return p && typeof p.src === 'string' && p.src.length < 2_000_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p.src) ? { id: Number(p.id) || 0, src: p.src } : null;
}

/** Short words for it: its text, else its place. */
export const pointLabel = (p) => (p.text ? `“${p.text.slice(0, 60)}${p.text.length > 60 ? '…' : ''}”` : p.selector.slice(-60));

/** The chip for the message box: a quote (quotes.js) that may carry a picture. page: whose page it is, in words. */
export function pointQuote(p, comment, page) {
  const said = String(comment || '').trim();
  return {
    kind: 'quote',
    from: `the page preview${page ? ` of ${line(page, 120).replace(/[[\]]/g, '')}` : ''}`,
    label: said || pointLabel(p),
    text: [said ? `My comment: ${said}` : 'I mean this element.', `Element: \`${p.selector}\``, p.tag ? `Tag: \`${p.tag}\`` : '', p.text ? `Its text: “${p.text}”` : '', `Size on my screen: ${p.w} × ${p.h}`].filter(Boolean).join('\n\n'),
    ...(p.src ? { src: p.src } : {}),
  };
}

/** The pictures of such chips, as attachments of the message. */
export const pointPictures = (list) => (list || []).filter((a) => a.kind === 'quote' && a.src).map((a, i) => ({ kind: 'image', src: a.src, name: `pointed-${i + 1}.jpg` }));
