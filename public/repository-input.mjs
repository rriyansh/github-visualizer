const REPOSITORY = /^(?:https:\/\/(?:www\.)?github\.com\/)?([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9._-]{1,104})\/?$/i;
const MAX_INPUT_LENGTH = 170;

/**
 * Parse a GitHub repository without allowing a general URL parser to
 * normalize backslashes, userinfo, dot segments, or escaped characters.
 */
export function parseRepositoryInput(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_INPUT_LENGTH ||
      /[^\x21-\x7e]/.test(raw)) return null;
  const match = REPOSITORY.exec(raw);
  if (!match) return null;
  const owner = match[1];
  const repo = match[2].replace(/\.git$/i, '');
  if (!repo || repo.length > 100 || repo === '.' || repo === '..' || /\.git$/i.test(repo)) return null;
  const key = (owner + '/' + repo).toLowerCase();
  return {owner,repo,key,url:'https://github.com/' + key};
}
