import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createSiteMetadata} from '../site-metadata.mjs';

const publicOrigin='https://visualizer.example.com';
const file=name=>readFile(new URL('../public/'+name,import.meta.url));
const index=async()=>String(await file('index.html'));
const extract=(html,pattern)=>html.match(pattern)?.[1];

test('localhost defaults to noindex, with no accidental public origin or sitemap entries',async()=>{
  const site=createSiteMetadata(), html=site.renderHtml(await index());
  assert.equal(site.origin,null);
  assert.equal(site.structuredDataHash,null);
  assert.equal(site.indexable,false);
  assert.match(html,/<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(html,/rel="canonical"|property="og:url"/);
  assert.equal(site.robotsTxt(),'User-agent: *\nDisallow: /\n');
  assert.doesNotMatch(site.sitemapXml(),/<loc>/);
});

test('public metadata uses one stable configured URL and includes SoftwareApplication schema',async()=>{
  const site=createSiteMetadata('https://VISUALIZER.example.com/');
  const html=site.renderHtml(await index());
  assert.equal(site.origin,publicOrigin);
  assert.equal(site.indexable,true);
  assert.match(html,/<meta name="robots" content="index, follow, max-image-preview:large">/);
  for(const pattern of [
    /rel="canonical" href="([^"]+)"/, /property="og:url" content="([^"]+)"/
  ]) assert.equal(extract(html,pattern),publicOrigin+'/');
  for(const pattern of [
    /property="og:image" content="([^"]+)"/, /name="twitter:image" content="([^"]+)"/
  ]) assert.equal(extract(html,pattern),publicOrigin+'/social-preview.png');
  assert.match(html,/<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html,/<meta property="og:type" content="website">/);
  const json=extract(html,/<script type="application\/ld\+json">(.*?)<\/script>/);
  assert.equal(site.structuredDataHash,'sha256-'+createHash('sha256').update(json).digest('base64'));
  const schema=JSON.parse(json);
  assert.deepEqual([schema['@type'],schema.url,schema.offers.price],['SoftwareApplication',publicOrigin+'/','0']);
  assert.equal(schema.aggregateRating,undefined);
  assert.match(site.robotsTxt(),/Disallow: \/api\//);
  assert.ok(site.robotsTxt().includes(publicOrigin+'/sitemap.xml'));
  assert.equal(extract(site.sitemapXml(),/<loc>(.*?)<\/loc>/),publicOrigin+'/');
});

test('share/query variants keep the landing canonical while excluding copies from indexing',async()=>{
  const site=createSiteMetadata(publicOrigin);
  const html=site.renderHtml(await index(),{indexable:false});
  assert.match(html,/<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(html,/content="index, follow/);
  assert.equal(extract(html,/rel="canonical" href="([^"]+)"/),publicOrigin+'/');
});

test('unsafe or non-public origin inputs reject rather than becoming metadata',()=>{
  for(const origin of [
    'http://visualizer.example.com','https://example.com/foo','https://example.com?x=y',
    'https://example.com/#foo','https://user@example.com','https://localhost','https://127.0.0.1',
    'https://192.168.1.2','https://example.com:8443','https://host.local','https://example.com/"',
    'https://example.com\\@other.example.com','https://[::1]','https://example.com\n'
  ]) assert.throws(()=>createSiteMetadata(origin),TypeError,origin);
});

test('preview and install icons are correctly sized real PNG assets',async()=>{
  const manifest=JSON.parse(String(await file('site.webmanifest')));
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.scope,'/');
  const imagePaths=[['social-preview.png',1200,630],...manifest.icons.map(icon=>[icon.src.slice(1),...icon.sizes.split('x').map(Number)])];
  for(const [path,w,h] of imagePaths){
    const png=await file(path);
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16),w);
    assert.equal(png.readUInt32BE(20),h);
    assert.ok(png.length<500000);
  }
  assert.match(String(await file('favicon.svg')),/<svg /);
});
