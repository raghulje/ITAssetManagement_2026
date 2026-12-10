export function PeopleActiveToggle({
  active,
  busy,
  onToggle,
}: {
  active: boolean
  busy?: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      className={`people-active${active ? ' is-on' : ''}`}
      aria-pressed={active}
      disabled={busy}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onToggle()
      }}
    >
      <span className="people-active__knob" aria-hidden />
      {busy ? 'Saving…' : active ? 'Active' : 'Inactive'}
    </button>
  )
}
