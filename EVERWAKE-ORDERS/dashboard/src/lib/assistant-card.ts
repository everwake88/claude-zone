// The card a chat shows for a filled cart: the restaurant's receipt, with the
// one button that continues on its page. Once ordered it follows the order.
// It talks to the chat over the open MCP Apps messages, so it works in any
// assistant that shows cards. It loads nothing and stores nothing.
// Change the address below whenever the card changes: chats keep the old one.
export const CARD_URI = 'ui://everwake/order-v1.html';

export const CARD_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Your order</title>
<style>
:root{color-scheme:light dark;--ink:#1d1c1a;--soft:#5f5c57;--dash:#cfcdc7;--good:#1f7a52;--sign:#0b222e;--on:#fff}
:root[data-theme=dark]{--ink:#f3f2ef;--soft:#b5b2ab;--dash:#5b5953;--good:#6cc79c}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--ink:#f3f2ef;--soft:#b5b2ab;--dash:#5b5953;--good:#6cc79c}}
*{box-sizing:border-box;margin:0}
body{font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",sans-serif;color:var(--ink);background:transparent}
header{background:var(--sign);color:var(--on);padding:16px 18px}
h1{font-size:22px;line-height:1.2;font-weight:750;text-wrap:balance}
header p{margin-top:4px}
main{padding:14px 18px 18px}
ul{list-style:none;padding:0}
li,.row{display:flex;justify-content:space-between;gap:14px}
li+li{margin-top:10px}
li b{font-weight:650;min-width:2ch;display:inline-block;margin-inline-end:8px}
li small{display:block;color:var(--soft);font-size:14px}
.n,.row dd{white-space:nowrap;font-variant-numeric:tabular-nums}
dl{border-top:2px dashed var(--dash);margin-top:14px;padding-top:12px}
.row{color:var(--soft)}.row+.row{margin-top:4px}.row.off{color:var(--good)}
.row.sum{color:var(--ink);font-size:20px;font-weight:750;margin-top:10px;align-items:baseline}
#state{margin-top:14px;font-weight:600}
a{display:flex;align-items:center;justify-content:center;min-height:50px;margin-top:14px;padding:10px 20px;border-radius:999px;background:var(--sign);color:var(--on);font-size:17px;font-weight:650;text-align:center;text-decoration:none;transition:transform 160ms cubic-bezier(.23,1,.32,1)}
a:active{transform:scale(.98)}
a:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
#note{margin-top:10px;color:var(--soft);font-size:14px}
[hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){a{transition:none}}
</style></head>
<body><div id="card" hidden><header><h1></h1><p></p></header><main><ul></ul><dl></dl><p id="state" role="status" hidden></p><a target="_blank" rel="noopener"></a><p id="note"></p></main></div>
<script>
(function(){
var W={ar:{to:"توصيل لـ ",from:"استلام من ",min:" دقيقة",ready:"جاهز خلال حوالي ",items:"الأصناف",off:"الخصم",vat:"الضريبة",fee:"التوصيل",free:"مجاني",later:"يتحدد في الفرع",sum:"الإجمالي",kg:" كجم",
 go:"كمّل الطلب",see:"تابع الطلب",note:"هتكتب عنوانك وتدفع على صفحة المطعم. لسه مفيش حاجة اتطلبت.",notePick:"هتكتب اسمك وتدفع على صفحة المطعم. لسه مفيش حاجة اتطلبت.",
 st:{waiting_for_payment:"مستنيين الدفع",waiting_for_confirmation:"فاضل تأكد الطلب برسالة واتساب",placed:"الطلب وصل المطعم",accepted:"المطعم أكد الطلب",preparing:"بيتجهز دلوقتي",ready:"الطلب جاهز",out_for_delivery:"الطلب في الطريق",delivered:"الطلب وصل، بالهنا والشفا",picked_up:"استلمت الطلب، بالهنا والشفا",expired:"الطلب ده وقته خلص. اطلب واحد جديد.",cancelled:"الطلب اتلغى",rejected:"المطعم اعتذر عن الطلب"}},
en:{to:"Delivery to ",from:"Pickup from ",min:" min",ready:"ready in about ",items:"Dishes",off:"Discount",vat:"VAT",fee:"Delivery",free:"Free",later:"Set by the branch",sum:"Total",kg:" kg",
 go:"Continue to order",see:"Follow the order",note:"You add your address and pay on the restaurant’s page. Nothing is ordered yet.",notePick:"You add your name and pay on the restaurant’s page. Nothing is ordered yet.",
 st:{waiting_for_payment:"Waiting for your payment",waiting_for_confirmation:"One step left: confirm it with a WhatsApp message",placed:"The restaurant has your order",accepted:"The restaurant accepted your order",preparing:"Being prepared now",ready:"Your order is ready",out_for_delivery:"On its way to you",delivered:"Delivered. Enjoy your meal",picked_up:"Collected. Enjoy your meal",expired:"This checkout has expired. Ask for a new one.",cancelled:"The order was cancelled",rejected:"The restaurant couldn’t take this order"}}};
var $=function(s){return document.querySelector(s)},root=document.documentElement,card=null,w=W.en,lang="en",locale="",timer=0,polls=0,follow=false,id=0,wait={};
function send(m){parent.postMessage(Object.assign({jsonrpc:"2.0"},m),"*")}
function ask(method,params){return new Promise(function(ok,no){var i=++id;wait[i]=[ok,no];send({id:i,method:method,params:params||{}})})}
function el(tag,text,cls){var e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e}
function money(n){var s=lang==="ar"?card.symbol:card.currency;return Number(n).toLocaleString("en-US",{maximumFractionDigits:2})+"\\u00a0"+s}
function row(k,v,cls){var d=el("div",null,"row"+(cls?" "+cls:""));d.append(el("dt",k),el("dd",v));return d}
function size(){send({method:"ui/notifications/size-changed",params:{height:Math.ceil($("#card").getBoundingClientRect().height)}})}
function draw(){
 lang=card.lang||(/^ar/i.test(locale||navigator.language||"")?"ar":"en");w=W[lang];
 root.lang=lang;root.dir=lang==="ar"?"rtl":"ltr";root.style.setProperty("--sign",card.color);root.style.setProperty("--on",card.on);
 var d=card.fulfilment==="delivery";
 $("h1").textContent=card.name[lang];
 $("header p").textContent=d?w.to+(card.area||"")+(card.minutes?(lang==="ar"?"، ":", ")+card.minutes+w.min:""):w.from+card.branch[lang]+(card.minutes?(lang==="ar"?"، ":", ")+w.ready+card.minutes+w.min:"");
 $("ul").replaceChildren.apply($("ul"),card.items.map(function(i){
  var li=el("li"),t=el("span");t.append(el("b",i.kg?i.quantity+w.kg:i.quantity+"×"),el("bdi",lang==="ar"?i.name:i.name_en));
  if(i.choices.length){var c=el("small");i.choices.forEach(function(x,k){if(k)c.append(lang==="ar"?"، ":", ");c.append(el("bdi",x))});t.append(c)}
  li.append(t,el("span",i.free?w.free:money(i.price),"n"));return li}));
 var dl=$("dl");dl.replaceChildren(row(w.items,money(card.subtotal)));
 if(card.discount>0)dl.append(row(w.off,"\\u2212"+money(card.discount),"off"));
 if(card.vat)dl.append(row(w.vat,money(card.vat)));
 if(d)dl.append(row(w.fee,card.delivery_fee==null?w.later:card.delivery_fee===0?w.free:money(card.delivery_fee)));
 dl.append(row(w.sum,money(card.total),"sum"));
 var a=$("a");a.href=card.url;a.textContent=w.go;$("#note").textContent=d?w.note:w.notePick;
 $("#card").hidden=false;size();check()}
function open(e){
 if(window.openai&&window.openai.openExternal){e.preventDefault();window.openai.openExternal({href:card.url,redirectUrl:false})}
 else if(host&&host.openLinks){e.preventDefault();ask("ui/open-link",{url:card.url}).catch(function(){})}
 follow=true;polls=0;clearTimeout(timer);timer=setTimeout(check,12000)}
var DONE=["delivered","picked_up","expired","cancelled","rejected"],host=null;
function state(s){
 if(!w.st[s])return;
 $("#state").textContent=w.st[s];$("#state").hidden=false;$("#note").hidden=true;
 var over=s==="expired"||s==="cancelled"||s==="rejected";$("a").hidden=over;$("a").textContent=s.indexOf("waiting")===0?w.go:w.see;size()}
// the order itself, while the card is on screen; it stops by itself
function check(){
 clearTimeout(timer);if(!host||!host.serverTools)return;
 if(document.hidden){timer=setTimeout(check,20000);return}
 ask("tools/call",{name:"get_order_status",arguments:{checkout_url:card.url}}).then(function(r){
  var s=r&&r.structuredContent&&r.structuredContent.status;state(s);
  if(s&&DONE.indexOf(s)<0&&(follow||s!=="checkout_not_opened")&&++polls<200)timer=setTimeout(check,20000)}).catch(function(){})}
function context(c){if(!c)return;if(c.theme)root.dataset.theme=c.theme;if(c.locale)locale=c.locale}
addEventListener("message",function(e){
 if(e.source!==parent)return;var m=e.data;if(!m||m.jsonrpc!=="2.0")return;
 if(m.id!=null&&!m.method){var p=wait[m.id];if(p){delete wait[m.id];m.error?p[1](m.error):p[0](m.result)}return}
 if(m.method==="ui/notifications/tool-result"){var c=m.params&&m.params._meta&&m.params._meta.card;if(c){card=c;draw()}}
 else if(m.method==="ui/notifications/host-context-changed"){context(m.params);if(card)draw()}
 else if(m.method==="ui/resource-teardown"){clearTimeout(timer);send({id:m.id,result:{}})}
 else if(m.id!=null)send({id:m.id,error:{code:-32601,message:"Method not found"}})});
$("a").addEventListener("click",open);
new ResizeObserver(size).observe($("#card"));
ask("ui/initialize",{protocolVersion:"2026-01-26",appInfo:{name:"everwake-order",version:"1.0.0"},appCapabilities:{}}).then(function(r){
 host=(r&&r.hostCapabilities)||{};context(r&&r.hostContext);send({method:"ui/notifications/initialized",params:{}});if(card)draw()}).catch(function(){});
})();
</script></body></html>`;
