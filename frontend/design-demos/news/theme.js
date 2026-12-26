const aliases = {
  paper: '--dsw-alias-bg-base',
  soft: '--dsw-alias-bg-layer-1',
  module: '--dsw-alias-bg-module-platform',
  sidebar: '--dsw-specific-sidebar-fill',
  ink: '--dsw-alias-label-primary',
  secondary: '--dsw-alias-label-secondary',
  rule: '--dsw-alias-border-l2',
  highlight: '--dsw-alias-interactive-bg-active',
  hover: '--dsw-alias-interactive-bg-hover',
}

export function followTheme() {
  const root = document.documentElement
  const host = window.frameElement?.ownerDocument.body
  const system = matchMedia('(prefers-color-scheme: dark)')

  function sync() {
    const styles = host && getComputedStyle(host)
    const embedded = !!styles?.getPropertyValue(aliases.paper).trim()
    const dark = host?.hasAttribute('data-ds-dark-theme') || (!embedded && system.matches)
    root.classList.toggle('dark', dark)
    root.classList.add('news-theme')
    for (const [name, alias] of Object.entries(aliases)) {
      const value = styles?.getPropertyValue(alias).trim()
      if (value) root.style.setProperty('--news-' + name, value)
      else root.style.removeProperty('--news-' + name)
    }
  }

  sync()
  system.addEventListener('change', sync)
  if (host) {
    const observer = new MutationObserver(sync)
    const attributes = { attributes: true, attributeFilter: ['data-ds-dark-theme', 'style', 'class'] }
    observer.observe(host, attributes)
    observer.observe(host.ownerDocument.documentElement, attributes)
    observer.observe(host.ownerDocument.head, { childList: true, subtree: true, characterData: true })
    window.addEventListener('pagehide', event => {
      if (!event.persisted) observer.disconnect()
    })
  }
}
