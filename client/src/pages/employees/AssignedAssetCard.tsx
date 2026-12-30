import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Field, dash, money, nestName, statusClass, statusTone } from '../assets/detail/helpers'

type Row = Record<string, unknown>

export default function AssignedAssetCard({
  asset,
  href,
  domain,
  actions,
}: {
  asset: Row
  href: string
  domain?: string
  actions?: ReactNode
}) {
  const assigned = asset.assigned_to as { name?: string } | null
  const status = asset.status as { name?: string } | undefined
  const tone = statusTone(Boolean(assigned), status?.name)

  return (
    <article className="vad-card emp-assigned-asset">
      <div className="vad-card__head">
        <h3>
          <Link to={href}>Basic information</Link>
        </h3>
        <div className="emp-assigned-asset-meta">
          {domain ? <span>{domain}</span> : null}
          {actions}
        </div>
      </div>
      <dl className="vad-info-grid">
        <Field label="Asset ID">{dash(asset.id)}</Field>
        <Field label="Asset tag">
          <Link to={href}>{dash(asset.asset_tag)}</Link>
        </Field>
        <Field label="Old asset tag">{dash(asset.old_asset_tag)}</Field>
        <Field label="Name">{dash(asset.name)}</Field>
        <Field label="Serial">{dash(asset.serial)}</Field>
        <Field label="Model">
          {nestName(asset.model)}
          {asset.model_number ? ` (${String(asset.model_number)})` : ''}
        </Field>
        <Field label="Type">{nestName(asset.category)}</Field>
        <Field label="Manufacturer">{nestName(asset.manufacturer)}</Field>
        <Field label="Status">
          <span className={`vad-status ${statusClass(tone)}`}>
            {assigned ? 'Assigned' : status?.name || '—'}
          </span>
        </Field>
        <Field label="Company">{nestName(asset.company)}</Field>
        <Field label="Department">{nestName(asset.department)}</Field>
        <Field label="Purchase cost">{money(asset.purchase_cost)}</Field>
      </dl>
    </article>
  )
}
