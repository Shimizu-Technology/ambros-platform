export interface HeadInlineScriptOptions {
  cookieName: string;
  copyVersion: number;
  appRootId?: string;
}

/**
 * Generates the tiny synchronous `<head>` inline boot script (co-signed Q5 D1 + R1).
 * Runs BEFORE first paint:
 * - Valid `v{copyVersion}.ok` cookie -> sets `html[data-age="ok"]` and removes `inert` from `#app`.
 * - Restricted cookie -> sets `html[data-age="restricted"]` so lockout panel renders on first paint.
 */
export function getHeadInlineScript(options: HeadInlineScriptOptions): string {
  const cookieName = JSON.stringify(options.cookieName);
  const okValue = JSON.stringify(`v${options.copyVersion}.ok`);
  const restrictedValue = JSON.stringify(`v${options.copyVersion}.restricted`);
  const appRootId = JSON.stringify(options.appRootId ?? "app");

  return [
    `(function(){`,
    `var d=document,c=d.cookie||"",k=${cookieName}+"=",p=c.split(";"),v="",i;`,
    `for(i=0;i<p.length;i++){var t=p[i].trim();if(t.indexOf(k)===0){try{v=decodeURIComponent(t.slice(k.length))}catch(e){v=""}break}}`,
    `if(v===${okValue}){`,
    `d.documentElement.dataset.age="ok";`,
    `var u=function(){var a=d.getElementById(${appRootId});if(a)a.removeAttribute("inert")};`,
    `u();if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",u,{once:true});`,
    `}else if(v===${restrictedValue}||v==="restricted"){`,
    `d.documentElement.dataset.age="restricted";`,
    `}`,
    `})();`,
  ].join("");
}
