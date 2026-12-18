const allowedStatuses=new Set([400,401,403,404,405,409,413,415,422,429,499,500,502,503,504]);
const internalMessage='Unexpected server error.';

export class HttpError extends Error {
  constructor(status,message,{code,retryAfter}={}){
    super(message);
    this.name='HttpError';
    this.status=allowedStatuses.has(status)?status:500;
    if(typeof code==='string'&&/^[a-z][a-z0-9_-]{0,39}$/.test(code))this.code=code;
    if(Number.isSafeInteger(retryAfter)&&retryAfter>0)this.retryAfter=Math.min(retryAfter,86400);
  }
}

export function publicError(error){
  if(!(error instanceof HttpError)||!allowedStatuses.has(error.status)){
    return {status:500,body:{error:internalMessage}};
  }
  const {status,code,retryAfter}=error;
  const message=status===500?internalMessage:error.message;
  return {status,body:{error:message,...(code?{code}:{})},...(retryAfter?{retryAfter}:{})};
}

export function httpSecurityHeaders({structuredDataHash,publicHttps=false}={}){
  const hash=typeof structuredDataHash==='string'
    ? structuredDataHash.replace(/^'/,'').replace(/'$/,'').replace(/^sha256-/,'') : '';
  // SHA-256 digests are 32 bytes, represented as 43 base64 characters plus padding.
  const scriptSources="'self'"+(/^[A-Za-z0-9+/]{43}=$/.test(hash)?" 'sha256-"+hash+"'":'');
  const csp=[
    "default-src 'self'",
    'script-src '+scriptSources,
    "script-src-attr 'none'",
    "style-src 'self' https://fonts.googleapis.com",
    "style-src-elem 'self' https://fonts.googleapis.com",
    // Existing diagram code updates layout through CSSOM property assignments.
    "style-src-attr 'none'",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https://avatars.githubusercontent.com data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "frame-src 'none'",
    "media-src 'none'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
  return {
    'Content-Security-Policy':csp,
    'X-Frame-Options':'DENY',
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'strict-origin-when-cross-origin',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    ...(publicHttps?{'Strict-Transport-Security':'max-age=31536000'}:{})
  };
}
