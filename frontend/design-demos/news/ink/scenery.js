// 以灰阶山脊、松林和水面叠出水墨题图，固定种子让同一篇资讯的封面保持一致。
const scenes = new Map()
export function scenery(index = 0) {
  if (scenes.has(index)) return scenes.get(index)
  const canvas = document.createElement('canvas')
  canvas.width = 1800
  canvas.height = 540
  const c = canvas.getContext('2d')
  c.scale(2, 2)
  let seed = 7568 + index * 1124
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const gray = (v, a = 1) => 'rgba(' + [v, v, v, a].join(',') + ')'
  const wash = (top, bottom, a, b) => {
    const g = c.createLinearGradient(0, top, 0, bottom)
    g.addColorStop(0, gray(a))
    g.addColorStop(1, gray(b))
    return g
  }
  const line = (x, y, dx, dy, width, color) => {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x + dx, y + dy)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  c.fillStyle = wash(0, 175, 214, 252)
  c.fillRect(0, 0, 900, 270)
  const sun = [535, 410, 628, 485, 590][index % 5]
  c.fillStyle = '#fff'
  c.beginPath()
  c.arc(sun, 75, 36, 0, 7)
  c.fill()
  function pine(x, y, h, v) {
    const lean = (rand() - .5) * h * .14
    line(x, y, lean, -h, .2 + h * .012, gray(v))
    for (let j = 0; j < h * 1.6; j++) {
      const a = rand() * .92
      const w = rand() * h * (.01 + .14 * a) * (j % 2 ? 1 : -1)
      const b = x + lean * (1 - a)
      const t = y - h * (1 - a)
      line(b, t, w, Math.abs(w) * .54, .4 + rand() * h * .018, gray(v, .85))
      line(b + w, t + Math.abs(w) * .54, -w * .42, -h * .055, .58, gray(v, .68))
    }
  }
  function ridge(points, shade, fog, trees, rough) {
    const heights = []
    function split(x, y, end, to, amount) {
      if (end - x <= 1) { heights[x] = y; return }
      const mid = Math.floor((x + end) / 2)
      const h = (y + to) / 2 + (rand() - .5) * amount
      split(x, y, mid, h, amount * .66)
      split(mid, h, end, to, amount * .66)
    }
    for (let j = 1; j < points.length; j++) {
      split(...points[j-1], ...points[j], rough)
    }
    const floor = Math.min(...heights)
    c.fillStyle = wash(floor, fog, shade, Math.min(249, shade + 105))
    c.beginPath()
    heights.forEach((h, x) => c.lineTo(x, h))
    c.lineTo(900, 272)
    c.lineTo(0, 272)
    c.closePath()
    c.fill()
    heights.forEach((y, x) => {
      const v = Math.min(249, shade + (y - floor) * 95 / (fog - floor))
      if (trees && rand() < .45) pine(x, y + 2, 3 + trees * rand() ** 3, v - rand() * 16)
      for (let i = 0; i < 3; i++) {
        const len = 1 + rand() ** 4 * 28
        line(x, y + rand() * 23, -len * .8, len, .8 + rand() * 2, gray(shade - 22, rand() * .08))
      }
    })
  }
  const d = (index % 3 - 1) * 36
  ridge([[0,60],[160,96],[280+d,38],[405,107],[520,132],[705+d,48],[830,82],[900,53]],201,155,0,51)
  ridge([[0,98],[115,48],[310,118],[385+d,90],[520,143],[690,111],[800,40],[900,110]],169,169,0,39)
  ridge([[0,32],[149,108],[235,78],[446,163],[598,135],[640,98],[790,145],[900,50]],140,169,3,29)
  ridge([[0,162],[80,136],[203,123],[360,170],[540,179],[715+d,125],[900,73]],101,183,9,23)
  ridge([[0,89],[145,121],[267,176],[444,189],[640,177],[770,160],[900,129]],82,203,14,15)
  c.fillStyle = wash(188,270,240,182)
  c.fillRect(0,188,900,82)
  for (let k = 0; k < 2200; k++) {
    const x = rand() * 900
    const y = rand() * 83
    line(x, y + 188, rand() * (6 + .42 * y), 0, rand() * .85, gray(Math.abs(x - sun) < 25 + y * .45 || rand() < .6 ? 255 : 114, rand() * .58))
  }
  ridge([[0,155],[103,174],[272,211],[330,231],[450,286],[610,275],[752,211],[816,214],[900,167]],62,320,19,13)
  ridge([[0,163],[145,220],[224,229],[330,260],[420,295],[680,288],[851,229],[900,210]],28,390,18,15)
  for (let i = 0; i < 15; i++) {
    const x = rand() * 125
    pine(x, 222 + x * .35, 36 + rand() * 85, 28 + rand() * 23)
    pine(900 - x * .58, 260, 38 + rand() * 86, 35 + rand() * 30)
  }
  // 远处群鸟与湖中一叶小舟。
  c.fillStyle = '#393939'
  for (let i = 0; i < 9; i++) {
    const x = sun - 145 + rand() * 107
    const y = 56 + (sun - x) * .18 + rand() * 19
    const w = rand() * 5 + 2
    c.beginPath()
    c.moveTo(x - w, y - w * .5)
    c.quadraticCurveTo(x, y - w * .22, x, y)
    c.quadraticCurveTo(x + w * .24, y - w * .58, x + w, y - w * .67)
    c.quadraticCurveTo(x + w * .28, y - w * .39, x, y + 1)
    c.fill()
  }
  c.save()
  c.translate(519 + d, 219)
  c.fill(new Path2D('M-25 -4Q-5 0 23 -3L17 1H-19ZM-4 -2L-2 -10L0 -11L2 -2ZM5 -1Q9 -12 16 -2Z'))
  c.beginPath()
  c.arc(-1,-12,1.4,0,7)
  c.fill()
  line(-15, 3, 18, -15, .7, '#333')
  for (let i = 0; i < 45; i++) line(rand() * 31 - 17, 2 + rand() * 6, rand() * 8, 0, .65, gray(12, rand() * .32))
  c.restore()
  const texture = c.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < texture.data.length; i += 4) {
    const value = texture.data[i] + (rand() + rand() - 1) * 14
    texture.data[i] = texture.data[i + 1] = texture.data[i + 2] = value
  }
  c.putImageData(texture, 0, 0)
  const result = canvas.toDataURL('image/jpeg', .91)
  scenes.set(index, result)
  return result
}

// 不同主题配以墨线、纸面折光或点阵波纹。
export function pattern(id) {
  if (scenes.has('art' + id)) return scenes.get('art' + id)
  const canvas = document.createElement('canvas')
  canvas.width = 1800
  canvas.height = 540
  const ctx = canvas.getContext('2d')
  ctx.scale(2, 2)
  const dark = [1, 4, 8].includes(id)
  const background = dark ? '#202020' : '#f1f1f1'
  const ink = dark ? '#fff' : '#151515'
  ctx.fillStyle = background
  ctx.fillRect(0, 0, 900, 270)
  ctx.strokeStyle = ctx.fillStyle = ink
  const { sin, cos, PI } = Math
  switch (id % 4) {
    case 1:
      for (let i = 0; i < 190; i++) {
        const a = i / 190
        ctx.beginPath()
        ctx.ellipse(350 + a * 245, 135 + 28 * sin(a * 9), 170, 108 + 31 * cos(7 * a), a * PI + id, 0, 2 * PI)
        ctx.globalAlpha = .35 + .3 * sin(a * PI)
        ctx.lineWidth = .62
        ctx.stroke()
      }
      break
    case 2:
      for (let j = 0; j < 25; j++) {
        const g = ctx.createLinearGradient(0, 40 + j * 8, 25, 177 + j * 8)
        g.addColorStop(0, '#909090')
        g.addColorStop(.65, '#fafafa')
        g.addColorStop(1, '#b5b5b5')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.moveTo(-10, 300)
        for (let x = -10; x <= 905; x += 3) {
          const z = x / 97 + id
          ctx.lineTo(x, 45 + j * 11 + sin(z * 1.12 + j / 10) * 46 + 25 * cos(z * 1.9 - j / 11))
        }
        ctx.lineTo(905, 300)
        ctx.fill()
      }
      break
    case 3:
      for (let i = 0; i < 3; i++) {
        const x = 310 + i * 145
        const y = 125 + cos(id + i * 3) * 46
        const r = [59, 102, 39][i]
        const g = ctx.createRadialGradient(x - r * .45, y - r * .39, 0, x, y, r)
        for (const [a,v] of [[0,'#fff'],[.43,'#ccc'],[.93,'#444'],[1,'#777']]) g.addColorStop(a,v)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, r, 0, 2 * PI)
        ctx.fill()
      }
      for (let k = 0; k < 20; k++) {
        ctx.beginPath()
        ctx.lineWidth = .48
        ctx.ellipse(455, 135, 293 + k * 7, 65 + k * 3, -.36, 0, PI)
        ctx.stroke()
      }
      break
    case 0:
      for (let x = 0; x < 900; x += 4.2) {
        for (let y = -48; y < 49; y++) {
          const a = x / 79 + y * .032 + id
          const z = sin(a) * 47 + cos(a * 1.56) * 33
          const h = 135 + z + y * (1.65 + sin(x / 105) * 1.38)
          ctx.beginPath()
          ctx.globalAlpha = .15 + .8 * cos(y / 36)
          ctx.arc(x, h, 1.15 + .5 * sin(a), 0, 7)
          ctx.fill()
        }
      }
  }
  const url = canvas.toDataURL('image/jpeg', .94)
  scenes.set('art' + id, url)
  return url
}
