// One small write of an Agent's (src/site/samples/<sample>/<language>/agent.json), made in the text as it stands by then: { find, to } (the one place `find` stands in the
// file becomes `to`), or several of them, one write. A text that has it already, or has no such place any more, comes back as it was.
export function edited(text, edit) {
  if (Array.isArray(edit)) return edit.reduce(edited, text);
  const { find, to } = edit;
  return text.includes(to) && !text.replaceAll(to, "").includes(find) ? text : text.replace(find, () => to);
}
