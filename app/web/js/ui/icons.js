// Íconos Lucide (ISC) dibujados en SVG local, para que la demo funcione sin internet.
// Uso: <ui-icon name="play"></ui-icon>; tamaño 1em y color del texto, como Iconify.

const PATHS = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  locate: '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};

class UiIcon extends HTMLElement {
  static observedAttributes = ['name'];

  connectedCallback() { this.render(); }

  attributeChangedCallback() { this.render(); }

  render() {
    const body = PATHS[this.getAttribute('name')] ?? '';
    this.innerHTML = `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }
}

customElements.define('ui-icon', UiIcon);
