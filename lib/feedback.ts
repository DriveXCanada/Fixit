/** Reads a free-text reply to "Were you served?" as yes / no / unknown. */
export function classifyServed(text: string): 'yes' | 'no' | 'unknown' {
  const t = text.toLowerCase().replace(/[’']/g, "'").trim();
  if (/^(no|nope|nah|n)\b/.test(t) || /\b(not served|wasn't served|weren't served|didn't (get )?serve|never (got )?served|did not|didn't|no show|turned away|cancel)/.test(t)) {
    return 'no';
  }
  if (/^(yes|yep|yeah|yup|y|ya)\b/.test(t) || /\b(served|fixed|done|great|good|thanks|thank you|excellent|awesome|quick|happy)\b/.test(t)) {
    return 'yes';
  }
  return 'unknown';
}
