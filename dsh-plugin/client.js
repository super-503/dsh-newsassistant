window.__ModuleLoader__.load({
  id: 'dsh-news-aibase',
  factory(require) {
    const { createElement: h } = require('react')

    const inject = ['slots']

    function NewsIcon({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M3 4h18v16H3zM7 8h4v4H7zM15 8h2m-2 4h2M7 16h10' }))
    }

    function NewsPanel() {
      return h('iframe', {
        src: './news-aibase/panel', title: '资讯助手', allowFullScreen: true,
        style: { flex: '1 1 auto', width: '100%', height: '100%', border: 0, minWidth: 0 }
      })
    }

    function apply(ctx) {
      const id = 'news-aibase'
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id }, NewsPanel))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id, order: 15, label: '资讯助手'
      }, NewsIcon))
    }
    return { inject, apply }
  }
})
