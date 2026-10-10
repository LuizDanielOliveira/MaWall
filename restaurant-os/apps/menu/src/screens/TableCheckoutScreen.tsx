import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Quote, Store } from '../api';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { maskPhone, money } from '../format';
import { controllerIdentity } from '../privacy-notice';
import { CheckoutPrivacyNotice, PrivacyNotice } from '../components/PrivacyNotice';
import type { CartLine } from '../state/cart';
import type { PaymentPolicy } from '../state/online-payment';
import { tableIntentsFor, type TableContextRef, type TableIntent } from '../state/table-order';
import { tt } from '../strings-table';
import '../shop-table.css';
import { t } from '../strings';
import { ta } from '../strings-app';

export type TableCheckoutScreenProps = {
  store:Store;
  table:{state:'none'|'loading'|'resolved'|'unavailable';label:string|null;sessionOpen:boolean;contextRef:TableContextRef|null};
  contact:{name:string;phone:string};rememberContact:boolean;accountContact?:boolean;
  lines:CartLine[];subtotalCents:number;quote:Quote|null;
  policy:PaymentPolicy;paymentIntent:TableIntent|null;
  terminalCardKind:'CREDIT'|'DEBIT';onTerminalCardKind:(kind:'CREDIT'|'DEBIT')=>void;
  cash:{needsChange:boolean|null;tendered:string;error:string|null};
  note:string;privacyAccepted:boolean;online:boolean;busy:boolean;
  canSubmit:boolean;blockedMessage:string|null;
  recovery:{state:'none'|'unknown'|'recovering';message?:string|null;canRetry?:boolean};error:string|null;
  onContact:(next:{name:string;phone:string})=>void;onRemember:(value:boolean)=>void;
  onPayment:(intent:TableIntent)=>void;onNeedsChange:(value:boolean)=>void;onTendered:(value:string)=>void;
  onNote:(value:string)=>void;onPrivacy:(value:boolean)=>void;
  onRetryTable:()=>void;onChangeTable:()=>void;onBack:()=>void;
  onSubmit:()=>Promise<void>;onRecover:()=>Promise<void>;onRetrySameOrder?:()=>Promise<void>;
};

/** Presentation only. Parent owns availability/contact/cash validation and the single journal coordinator. */
export function TableCheckoutScreen(props:TableCheckoutScreenProps){
  const title=useRef<HTMLHeadingElement>(null);const busy=useRef(false);const [changeOpen,setChangeOpen]=useState(false);const [privacyOpen,setPrivacyOpen]=useState(false);const [actionFailed,setActionFailed]=useState(false);
  const {store,table,contact,cash,recovery}=props;
  const pending=recovery.state!=='none';const editingLocked=props.busy||pending;
  const methods=tableIntentsFor(props.policy);
  const resolved=store.capabilities.table===true&&store.fulfillment.table===true&&table.state==='resolved'&&table.sessionOpen&&table.contextRef!==null;
  const invalidQuote=props.quote!==null&&(!props.quote.totals||props.quote.coupon?.applied===true||props.quote.totals.discountCents!==0||props.quote.totals.feeCents!==0);
  const totalCents=invalidQuote?props.subtotalCents:props.quote?.totals?.totalCents??props.subtotalCents;
  const canSubmit=props.canSubmit&&resolved&&!editingLocked&&props.online&&props.privacyAccepted&&props.lines.length>0&&props.quote!==null&&!invalidQuote&&props.paymentIntent!==null&&methods.includes(props.paymentIntent)&&(props.paymentIntent!=='CASH_ON_DELIVERY'||cash.needsChange!==null&&cash.error===null);
  const controller=controllerIdentity(store);
  const noticePresented=controller!==null;
  useEffect(()=>{if(noticePresented&&!props.privacyAccepted)props.onPrivacy(true);},[noticePresented,props.privacyAccepted,props.onPrivacy]);
  useEffect(()=>{title.current?.focus({preventScroll:true});},[]);
  const invoke=async(action:()=>Promise<void>)=>{if(busy.current)return;busy.current=true;setActionFailed(false);try{await action();}catch{setActionFailed(true);}finally{busy.current=false;}};
  const submit=(event:FormEvent)=>{event.preventDefault();if(!canSubmit)return;void invoke(props.onSubmit);};
  return <main className="shop shop-table" id="conteudo-principal" data-screen="checkout-table">
    <header className="shop-table__header"><button type="button" disabled={props.busy} onClick={props.onBack} aria-label={tt.back}><Icon name="chevron-left"/></button><div><h1 ref={title} data-step-title="checkout-table" tabIndex={-1}>{tt.title}</h1><p>{store.branchLabel??store.name}</p></div></header>
    {pending?<section className="shop-table__recovery" aria-labelledby="table-recovery-title"><Icon name="alert"/><h2 id="table-recovery-title">{tt.unknownTitle}</h2><p>{recovery.message??tt.unknown}</p><p>{tt.waiting}</p><button type="button" disabled={props.busy||recovery.state==='recovering'||!props.online} onClick={()=>{void invoke(props.onRecover);}}>{recovery.state==='recovering'?tt.recovering:tt.recover}</button>{recovery.canRetry&&props.onRetrySameOrder?<button type="button" disabled={props.busy||recovery.state==='recovering'||!props.online} onClick={()=>{if(props.onRetrySameOrder)void invoke(props.onRetrySameOrder);}}>{tt.retrySame}</button>:null}</section>:null}
    <form onSubmit={submit}>
      <section className="shop-table__block"><h2><span aria-hidden="true">1</span>{tt.receiving}</h2><p className="shop-table__mode">{ta.table.mode}</p>
        <div className="shop-table__mesa"><Icon name="orders"/><div><strong>{table.label??(table.state==='loading'?tt.loading:ta.table.mode)}</strong><p>{resolved?tt.qrHint:table.state==='resolved'?tt.closed:table.state==='loading'?tt.loading:tt.unavailable}</p></div><button type="button" disabled={editingLocked} onClick={()=>setChangeOpen(true)}>{tt.change}</button></div>
        {!resolved?<button type="button" className="shop-table__retry" disabled={editingLocked||!props.online||table.state==='loading'} onClick={props.onRetryTable}>{tt.retry}</button>:null}
      </section>
      <section className="shop-table__block"><h2><span aria-hidden="true">2</span>{tt.payment}</h2><p>{tt.paymentHint}</p>
        {methods.length?<fieldset className="shop-table__payments" disabled={editingLocked}><legend className="shop-table__sr">{tt.payment}</legend>{methods.map(method=><label key={method} className={props.paymentIntent===method?'is-selected':''}><input type="radio" name="table-payment" value={method} checked={props.paymentIntent===method} onChange={()=>props.onPayment(method)}/><Icon name={method==='CASH_ON_DELIVERY'?'cash':method==='PIX_ON_DELIVERY'?'pix':'machine'}/><span>{tt.payments[method]}</span></label>)}</fieldset>:<p role="status">{tt.noPayment}</p>}
        {props.paymentIntent==='CARD_ON_DELIVERY'?<fieldset className="shop-table__cash" disabled={editingLocked}><legend>{tt.cardKind}</legend><div><label><input type="radio" name="table-card-kind" checked={props.terminalCardKind==='CREDIT'} onChange={()=>props.onTerminalCardKind('CREDIT')}/>{ta.table.credit}</label><label><input type="radio" name="table-card-kind" checked={props.terminalCardKind==='DEBIT'} onChange={()=>props.onTerminalCardKind('DEBIT')}/>{ta.table.debit}</label></div></fieldset>:null}
        {props.paymentIntent==='CASH_ON_DELIVERY'?<fieldset className="shop-table__cash" disabled={editingLocked}><legend>{t.payment.needsChange}</legend><div><label><input type="radio" name="table-change" checked={cash.needsChange===false} onChange={()=>props.onNeedsChange(false)}/>{tt.noChange}</label><label><input type="radio" name="table-change" checked={cash.needsChange===true} onChange={()=>props.onNeedsChange(true)}/>{tt.needsChange}</label></div>{cash.needsChange===true?<label htmlFor="table-tendered">{tt.tendered}<input id="table-tendered" inputMode="decimal" value={cash.tendered} maxLength={24} onChange={event=>props.onTendered(event.target.value)} aria-invalid={cash.error!==null} aria-describedby={cash.error?'table-cash-error':undefined}/></label>:null}{cash.error?<p id="table-cash-error" role="alert">{cash.error}</p>:null}</fieldset>:null}
      </section>
      <section className="shop-table__block"><h2><span aria-hidden="true">3</span>{tt.data}</h2><fieldset className="shop-table__contact" disabled={editingLocked}><legend className="shop-table__sr">{tt.data}</legend><label htmlFor="table-name">{props.accountContact?tt.nameOptional:tt.name}<input id="table-name" autoComplete="name" value={contact.name} maxLength={80} onChange={event=>props.onContact({...contact,name:event.target.value})}/></label><label htmlFor="table-phone">{props.accountContact?tt.accountPhone:tt.phone}<input id="table-phone" type="tel" autoComplete="tel" inputMode="tel" value={props.accountContact?maskPhone(contact.phone):contact.phone} maxLength={24} readOnly={props.accountContact} aria-describedby="table-contact-hint" onChange={event=>props.onContact({...contact,phone:event.target.value})}/></label><p id="table-contact-hint">{props.accountContact?tt.accountHint:tt.local}</p>{props.accountContact?null:<label className="shop-table__check"><input type="checkbox" checked={props.rememberContact} onChange={event=>props.onRemember(event.target.checked)}/>{t.checkout.rememberData}</label>}<label htmlFor="table-note">{tt.note}<textarea id="table-note" value={props.note} maxLength={400} onChange={event=>props.onNote(event.target.value)}/></label></fieldset>
        <ul className="shop-table__items" aria-label={tt.items}>{props.lines.map((line,index)=><li key={`${line.productId}:${index}`}><b>{line.quantity}×</b><div><strong>{line.name}</strong>{line.modifierSummary?<p>{line.modifierSummary}</p>:null}{line.note?<p>{line.note}</p>:null}</div><span>{money(line.priceCents*line.quantity,store)}</span></li>)}</ul>
        <dl className="shop-table__totals"><div><dt>{t.cart.subtotal}</dt><dd>{money(props.subtotalCents,store)}</dd></div><div><dt>{tt.fee}</dt><dd>{money(0,store)}</dd></div><div><dt>{t.cart.total}</dt><dd>{money(totalCents,store)}</dd></div></dl><p>{tt.coupon}</p>
      </section>
      {controller?<section className="shop-table__privacy"><CheckoutPrivacyNotice onOpen={()=>setPrivacyOpen(true)}/></section>:null}
      {!props.online?<p className="shop-table__notice" role="status">{tt.offline}</p>:null}{invalidQuote?<p className="shop-table__notice" role="status">{tt.invalidQuote}</p>:null}{props.blockedMessage?<p className="shop-table__notice" role="status">{props.blockedMessage}</p>:null}{props.error?<p className="shop-table__notice" role="alert">{props.error}</p>:actionFailed?<p className="shop-table__notice" role="alert">{tt.actionFailed}</p>:null}
      <footer className="shop-table__footer"><button type="submit" disabled={!canSubmit}>{props.busy?t.checkout.submitting:tt.submit}<span>{money(totalCents,store)}</span></button></footer>
    </form>
    {changeOpen?<Sheet title={tt.changeTitle} onClose={()=>setChangeOpen(false)}><p>{tt.changeHint}</p><div className="shop-table__sheet-actions"><button type="button" disabled={editingLocked} onClick={()=>{props.onChangeTable();setChangeOpen(false);}}>{tt.change}</button><button type="button" onClick={()=>setChangeOpen(false)}>{tt.continue}</button></div></Sheet>:null}
    {privacyOpen&&controller?<Sheet title={t.checkout.privacyLink} onClose={()=>setPrivacyOpen(false)}><PrivacyNotice controller={controller}/></Sheet>:null}
  </main>;
}
