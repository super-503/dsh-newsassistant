import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

export function usePanelLayout(section, initiallyHidden = false) {
  const compactScreen = matchMedia('(max-width: 899px)')
  const compact = ref(compactScreen.matches)
  const smallScreen = matchMedia('(max-width: 525px)')
  const shortSearch = ref(smallScreen.matches)
  function updateSearch() {
    shortSearch.value = smallScreen.matches
  }
  const sidebarHidden = ref(initiallyHidden)
  const menuOpen = ref(false)
  const showSidebar = computed(() => compact.value ? menuOpen.value : !sidebarHidden.value)
  const sidebarToggle = ref()
  const keyboard = ref(false)

  function resize() {
    compact.value = compactScreen.matches
    menuOpen.value = false
  }
  function toggleSidebar() {
    if (compact.value) menuOpen.value = !menuOpen.value
    else sidebarHidden.value = !sidebarHidden.value
    nextTick(() => {
      if (keyboard.value) sidebarToggle.value?.focus()
      if (showSidebar.value) document.querySelector('nav [aria-current]')?.scrollIntoView({ block: 'nearest' })
    })
  }
  function onKey(event) {
    keyboard.value = true
    if (event.key === 'Escape' && menuOpen.value) toggleSidebar()
  }
  function closeOnSelect(event) {
    if (event.target.closest('nav button:not(.fold)')) menuOpen.value = false
  }
  watch(section, async () => {
    await nextTick()
    document.querySelector('nav [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  })

  onMounted(() => {
    compactScreen.addEventListener('change', resize)
    smallScreen.addEventListener('change', updateSearch)
  })
  onUnmounted(() => {
    compactScreen.removeEventListener('change', resize)
    smallScreen.removeEventListener('change', updateSearch)
  })
  return { showSidebar, sidebarToggle, menuOpen, shortSearch, keyboard, toggleSidebar, closeOnSelect, onKey }
}
