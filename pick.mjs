// Auto model + effort: a light, explainable guess from the message itself (no extra AI call).
const BIG = /\b(refactor|architect\w*|implement|build (a|the|an)|migrat\w*|debug\w*|investigat\w*|root cause|design|rewrite|performance|security|race condition|deadlock|why (does|is|do)|figure out|end[- ]to[- ]end|across (the|all)|whole (repo|codebase|project)|plan (the|a|out))\b/i;
const SMALL = /^(what|where|which|who|when|is|are|does|do|can you (explain|show|list|tell)|explain|show|list|summari[sz]e|translate|rename|typo|format|fix (the|a|this) typo|add a comment|was|wie|wo|welche|erkl[äa]r|zeig)\b/i;
const FOLLOW = /^(yes|yep|ja|ok(ay)?|go( ahead)?|do it|continue|weiter|mach|sure|please do|1|2|3|a|b|c|option \w+|sounds good|passt|perfect)[.! ]*$/i;

export function pickModel(text = '', { images = 0, last = null } = {}) {
  const t = String(text).trim(), len = t.length;
  if (FOLLOW.test(t) && last) return { ...last, why: 'follow-up: kept the last choice' };
  if (images > 1 || len > 900 || BIG.test(t)) return { model: 'opus', effort: 'high', why: images > 1 ? 'several attachments' : len > 900 ? 'long, detailed task' : 'complex task' };
  if (len < 180 && SMALL.test(t)) return { model: 'sonnet', effort: 'low', why: 'short question or small change' };
  return { model: 'opus', effort: 'medium', why: 'normal task' };
}
export const MODEL_NAMES = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
