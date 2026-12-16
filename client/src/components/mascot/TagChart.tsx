export type ChartSlice = { label: string; value: number; color: string }

export type TagInsight = {
  stock: number
  assigned: number
  eol_due: number
  statuses: { label: string; value: number }[]
}

const COLORS = ['#17a2b4', '#f2761c', '#0c9f68', '#e5304a', '#0284c7', '#334155', '#2cc4d4', '#ffbe55']

export function insightSlices(insight: TagInsight): ChartSlice[] {
  return [
    { label: 'In stock', value: insight.stock, color: COLORS[0] },
    { label: 'Assigned', value: insight.assigned, color: COLORS[1] },
    { label: 'EOL due', value: insight.eol_due, color: COLORS[3] },
  ]
}

export function statusSlices(insight: TagInsight): ChartSlice[] {
  return insight.statuses.map((row, i) => ({
    label: row.label,
    value: row.value,
    color: COLORS[i % COLORS.length],
  }))
}

function arc(cx: number, cy: number, r: number, start: number, end: number) {
  const x1 = cx + Math.cos(start) * r
  const y1 = cy + Math.sin(start) * r
  const x2 = cx + Math.cos(end) * r
  const y2 = cy + Math.sin(end) * r
  const large = end - start > Math.PI ? 1 : 0
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`
}

export function TagChart({ title, slices }: { title: string; slices: ChartSlice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  let angle = -Math.PI / 2
  const paths = total
    ? slices.filter((slice) => slice.value > 0).map((slice) => {
      const sweep = (slice.value / total) * Math.PI * 2
      const start = angle
      angle += sweep
      if (sweep >= Math.PI * 2 - 0.001) return { ...slice, full: true, d: '' }
      return { ...slice, full: false, d: arc(70, 70, 58, start, angle - 0.0001) }
    })
    : []
  const max = Math.max(...slices.map((slice) => slice.value), 1)
  return (
    <figure className="tag-chart">
      <figcaption>{title}</figcaption>
      <div className="tag-chart__pie">
        <svg viewBox="0 0 140 140" role="img" aria-label={title}>
          <circle cx="70" cy="70" r="58" fill="#e8f6f9" />
          {paths.map((slice) => slice.full
            ? <circle key={slice.label} cx="70" cy="70" r="58" fill={slice.color} />
            : <path key={slice.label} d={slice.d} fill={slice.color} />)}
          <circle cx="70" cy="70" r="28" fill="#fff" />
          <text x="70" y="74" textAnchor="middle" fontSize="13" fontWeight="700" fill="#0F172A">{total}</text>
        </svg>
        <ul>
          {slices.map((slice) => (
            <li key={slice.label}>
              <i style={{ background: slice.color }} />
              <span>{slice.label}</span>
              <b>{slice.value}</b>
            </li>
          ))}
        </ul>
      </div>
      <div className="tag-chart__bars">
        {slices.map((slice) => (
          <div key={slice.label}>
            <span>{slice.label}</span>
            <span className="tag-chart__track"><i style={{ width: `${Math.max(4, Math.round((slice.value / max) * 100))}%`, background: slice.color }} /></span>
            <b>{slice.value}</b>
          </div>
        ))}
      </div>
    </figure>
  )
}

export function chartPng(title: string, slices: ChartSlice[]) {
  const canvas = document.createElement('canvas')
  canvas.width = 880
  canvas.height = 520
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#f7fbfc'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#0f6b7a'
  ctx.font = '700 28px sans-serif'
  ctx.fillText(title, 36, 48)
  ctx.fillStyle = '#64748B'
  ctx.font = '16px sans-serif'
  ctx.fillText('Refex Asset Management', 36, 76)

  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1
  let angle = -Math.PI / 2
  const cx = 220
  const cy = 290
  const radius = 140
  slices.forEach((slice) => {
    const sweep = (slice.value / total) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.fillStyle = slice.color
    if (sweep >= Math.PI * 2 - 0.001) ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    else ctx.arc(cx, cy, radius, angle, angle + sweep)
    ctx.closePath()
    ctx.fill()
    angle += sweep
  })
  ctx.beginPath()
  ctx.fillStyle = '#fff'
  ctx.arc(cx, cy, 62, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#0F172A'
  ctx.font = '700 22px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(String(slices.reduce((sum, slice) => sum + slice.value, 0)), cx, cy + 8)

  ctx.textAlign = 'left'
  slices.forEach((slice, index) => {
    const y = 140 + index * 48
    ctx.fillStyle = slice.color
    ctx.fillRect(430, y, 18, 18)
    ctx.fillStyle = '#0F172A'
    ctx.font = '600 18px sans-serif'
    ctx.fillText(`${slice.label}  ${slice.value}`, 460, y + 16)
    ctx.fillStyle = '#eef2f6'
    ctx.fillRect(430, y + 26, 360, 10)
    ctx.fillStyle = slice.color
    const width = Math.max(8, Math.round((slice.value / Math.max(...slices.map((item) => item.value), 1)) * 360))
    ctx.fillRect(430, y + 26, width, 10)
  })
  return canvas.toDataURL('image/png')
}

export function downloadChart(title: string, slices: ChartSlice[]) {
  const href = chartPng(title, slices)
  if (!href) return
  const link = document.createElement('a')
  link.href = href
  link.download = `${title.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'tag-report'}.png`
  link.click()
}
