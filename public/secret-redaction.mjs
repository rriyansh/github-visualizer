// Shared, non-executing redaction for untrusted public source and locally imported text.
const MARKER = '[REDACTED]';
const MAX_TEXT = 1024 * 1024;
const hostedTokens = [
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /(?<=\bBearer[ \t]{1,8})[A-Za-z0-9._~+\/-]{18,}={0,2}/gi,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{30,255})\b/g,
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
];
const assignedSecret = /(^|[^\w-])(["']?[\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|connection[_-]?string)[\w-]*["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s,;#{}\[\]]+)/gim;

/** @param {string} path */
export function isSensitiveSourcePath(path) {
  const name = typeof path === 'string' ? path.split('/').at(-1)?.toLowerCase() : '';
  return !!name && (/^\.env(?:\.|$)/.test(name)
    || /^(?:\.npmrc|\.pypirc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519))$/.test(name)
    || /\.(?:pem|key|p12|pfx|jks)$/.test(name));
}

/** @param {string} text @returns {{text: string, redactions: number}} */
export function redactSecrets(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return {text: '', redactions: 0};
  let redactions = 0;
  for (const pattern of hostedTokens) {
    text = text.replace(pattern, match => {
      redactions++;
      // Preserve line numbers so source links and analysis locations still match.
      return MARKER + (match.match(/\r\n|\r|\n/g) || []).join('');
    });
  }
  text = text.replace(assignedSecret, (whole, lead, assignment) => {
    const value = whole.slice(lead.length + assignment.length);
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
    // Keep variable references usable and avoid masking short symbolic identifiers.
    if (/^(?:process\.env\.|import\.meta\.env\.|\$\{)/.test(value) ||
        (!quote && (/^[A-Za-z_$][\w.$]*$/.test(value) || /^\d+$/.test(value))) ||
        value.includes(MARKER)) return whole;
    redactions++;
    return lead + assignment + quote + MARKER + quote;
  });
  return {text, redactions};
}
