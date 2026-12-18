import {createHash} from 'node:crypto';

const NAME='GitHub Visualizer';
const TITLE='GitHub Visualizer | Explore Repository Architecture';
const DESCRIPTION='Visualize public GitHub repositories with interactive file maps, commit replay, dependency analysis, and code health signals.';
const IMAGE_ALT='GitHub Visualizer: a branching repository graph on a blue background';
const FALLBACK='<meta name="robots" content="noindex, nofollow">';
const SLOT=FALLBACK+'\n<!-- public-site-metadata -->';
const escape=value=>value.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

function checkedOrigin(value){
  if(value===undefined||value===null||value==='')return null;
  if(typeof value!=='string'||value.length>262||!/^[Hh][Tt][Tt][Pp][Ss]:\/\/[A-Za-z0-9.-]+\/?$/.test(value))
    throw new TypeError('Public site origin must be an HTTPS origin with a DNS hostname, without credentials, ports, or paths.');
  const url=new URL(value),host=url.hostname;
  const labels=host.split('.');
  if(labels.length<2||host.length>253||!labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))||
    !/^[a-z][a-z0-9-]+$/.test(labels.at(-1))||/\.(?:localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(host)||
    host==='localhost.localdomain')
    throw new TypeError('Public site origin must have a public DNS hostname.');
  return url.origin;
}

function jsonLd(canonical,image){
  const data={
    '@context':'https://schema.org',
    '@type':'SoftwareApplication',
    name:NAME,
    description:DESCRIPTION,
    url:canonical,
    image,
    applicationCategory:'DeveloperApplication',
    operatingSystem:'Web browser',
    isAccessibleForFree:true,
    offers:{'@type':'Offer',price:'0',priceCurrency:'USD'}
  };
  return JSON.stringify(data).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
    .replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}

/** Public URLs come only from trusted launch configuration, never the HTTP Host. */
export function createSiteMetadata(publicOrigin){
  const origin=checkedOrigin(publicOrigin);
  const canonical=origin&&origin+'/';
  const image=origin&&origin+'/social-preview.png';
  const data=origin&&jsonLd(canonical,image);
  const structuredDataHash=data&&('sha256-'+createHash('sha256').update(data).digest('base64'));
  function renderHtml(template,{indexable=true}={}){
    if(!origin)return template;
    const tags=[
      indexable?'<meta name="robots" content="index, follow, max-image-preview:large">':FALLBACK,
      '<link rel="canonical" href="'+escape(canonical)+'">',
      ...Object.entries({
        'og:type':'website','og:site_name':NAME,'og:title':TITLE,'og:description':DESCRIPTION,
        'og:url':canonical,'og:image':image,'og:image:type':'image/png',
        'og:image:width':'1200','og:image:height':'630','og:image:alt':IMAGE_ALT
      }).map(([key,val])=>'<meta property="'+key+'" content="'+escape(val)+'">'),
      ...Object.entries({
        'twitter:card':'summary_large_image','twitter:title':TITLE,
        'twitter:description':DESCRIPTION,'twitter:image':image,'twitter:image:alt':IMAGE_ALT
      }).map(([key,val])=>'<meta name="'+key+'" content="'+escape(val)+'">'),
      '<script type="application/ld+json">'+data+'</script>'
    ];
    return template.replace(SLOT,()=>tags.join('\n'));
  }
  function robotsTxt(){
    return origin?'User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: '+origin+'/sitemap.xml\n':
      'User-agent: *\nDisallow: /\n';
  }
  function sitemapXml(){
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
      (canonical?'  <url><loc>'+escape(canonical)+'</loc></url>\n':'')+'</urlset>\n';
  }
  return {origin,indexable:!!origin,structuredDataHash,renderHtml,robotsTxt,sitemapXml};
}
