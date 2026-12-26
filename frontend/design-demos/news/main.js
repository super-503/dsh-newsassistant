import {createApp} from 'vue'
import {ElSwitch,ElInput,ElButton,ElDialog,ElIcon,ElCheckbox} from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import '@/styles/design-system/index.css'
import '@/views/newsAdmin/newsAdminElement.scss'
import Live from './Live.vue'
import './demo.css'
import './reading.css'
import './layouts.css'
import './ink/ink.css'
import {followTheme} from './theme.js'
followTheme()
const app=createApp(Live)
for (const c of [ElSwitch,ElInput,ElButton,ElDialog,ElIcon,ElCheckbox]) app.component(c.name,c)
app.mount('#root')
