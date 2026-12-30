// A rail carries one panel, along just one of the opening's local axes.
export function guidedDoor({lift,slide}) {
  return lift === true && slide === undefined || slide === true && lift === undefined;
}

export function positionPanel(panel, open) {
  if (panel.hasAttribute('data-slide')) panel.setAttribute('x',panel.parentNode.getAttribute('width') / (open ? 1 : 12));
  else panel.setAttribute('y',open ? -panel.getAttribute('height') : 0);
}
