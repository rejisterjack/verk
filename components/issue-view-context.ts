"use client";

import { useCallback, useEffect, useState, type MouseEvent } from "react";

type Layout = "list" | "board" | "table";
type Row = { id: string; number?: number | null };
type Origin = {
  slug: string;
  layout: Layout;
  href: string;
  order: number[];
  selected: number;
  expires: number;
  sort?: {key: string; dir: 1 | -1} | null;
};

// Only keep the last soft navigation in this tab. Never persist issue details
// or pass search terms in shared issue links.
let origin: Origin | null = null;
const ttl = 30 * 60_000;

function current(slug:string) {
  if (!origin || origin.expires < Date.now() || origin.slug !== slug) return null;
  return origin;
}

export function useIssueView(
  slug:string,layout:Layout,rows:readonly Row[],
  focus:(id:string,sort:Origin["sort"])=>void,
  sort?:Origin["sort"],
) {
  const remember=useCallback((number:number|null|undefined)=>{
    if (!number) return;
    const order=Array.from(new Set(rows.flatMap(row=>row.number ? [row.number] : [])));
    if (!order.includes(number)) return;
    origin={slug,layout,href:location.pathname+location.search,order,selected:number,expires:Date.now()+ttl,sort};
  },[slug,layout,rows,sort]);

  function capture(event:MouseEvent<HTMLElement>) {
    if(event.button!==0||event.ctrlKey||event.shiftKey||event.altKey||event.metaKey) return;
    const link=event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    const prefix="/t/"+slug+"/issues/";
    if(!link || link.origin!==location.origin || !link.pathname.startsWith(prefix) || link.target==="_blank") return;
    remember(Number(link.pathname.slice(prefix.length)));
  }

  useEffect(()=>{
    const saved=current(slug);
    if(!saved||saved.layout!==layout||saved.href!==location.pathname+location.search) return;
    const row=rows.find(r=>r.number===saved.selected);
    if (!row) return;
    origin=null;
    focus(row.id,saved.sort);
    // Let a virtualized list mount the selected row before restoring DOM focus.
    requestAnimationFrame(()=>{
      if(location.pathname+location.search!==saved.href) return;
      const links=document.querySelectorAll<HTMLAnchorElement>('a[href="/t/'+CSS.escape(slug)+'/issues/'+saved.selected+'"]');
      const link=Array.from(links).find(el=>el.getClientRects().length>0 && el.closest('[data-issue-view="'+layout+'"]'));
      link?.scrollIntoView({block:"nearest",inline:"nearest"});
      link?.focus({preventScroll:true});
    });
  },[slug,layout,rows,focus]);
  return {remember,capture};
}

export function useIssueOrigin(slug:string,number:number) {
  const [saved,setSaved]=useState<Origin|null>(null);
  useEffect(()=>{
    const view=current(slug);
    setSaved(view?.selected===number ? view : null);
  },[slug,number]);
  if(!saved || saved.slug!==slug || saved.selected!==number) return null;
  const index=saved.order.indexOf(number);
  if(index<0) return null;
  return {
    href:saved.href, previous:saved.order[index-1]??null,next:saved.order[index+1]??null,
    position:index+1,count:saved.order.length,
    select(value:number) {
      if(saved.order.includes(value)) origin={...saved,selected:value,expires:Date.now()+ttl};
    },
  };
}
