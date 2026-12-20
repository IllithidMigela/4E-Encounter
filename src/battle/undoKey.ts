export function undoKey(e:KeyboardEvent){
  return !e.defaultPrevented && !e.repeat && !e.isComposing && !!(e.ctrlKey || e.metaKey) &&
    !e.shiftKey && !e.altKey && e.key.toLowerCase()==="z" &&
    !(typeof Element!=="undefined" && e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role="textbox"]'));
}
